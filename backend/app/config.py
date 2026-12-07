"""Configuração lida do ambiente ou do .env na raiz do repositório."""

from functools import lru_cache
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[2]
LOCAL_DB_PATH = REPO_ROOT / "backend" / "data" / "justrun.db"

# Usuário fixo do modo local (não existe login no terminal)
LOCAL_USER_ID = "00000000-0000-4000-8000-000000000001"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=REPO_ROOT / ".env", extra="ignore")

    # local: SQLite em arquivo, sem login. supabase: Postgres do Supabase + login por e-mail e senha.
    justrun_mode: Literal["local", "supabase"] = "local"
    database_url: str = ""

    supabase_url: str = ""
    supabase_anon_key: str = ""
    # Só para projetos que ainda assinam o JWT com o segredo HS256 antigo.
    # Sem ele, o backend valida pelas chaves públicas (JWKS) do projeto.
    supabase_jwt_secret: str = ""

    # Chave Fernet para criptografar tokens da Garmin antes de gravar no banco
    token_encryption_key: str = ""

    cors_origins: str = ""
    serve_frontend: bool = True

    # Fuso padrão quando o app não manda o cabeçalho X-Timezone
    default_timezone: str = "America/Sao_Paulo"

    # Garmin: chave da Personal API. Só vale no modo local (no Supabase cada usuário cola a
    # própria chave no app, e ela fica criptografada no banco).
    garmin_api_key: str = ""
    # OAuth oficial (programa de desenvolvedores da Garmin). Sem client id, só o modo mock.
    garmin_oauth_client_id: str = ""
    garmin_oauth_client_secret: str = ""
    garmin_oauth_redirect_uri: str = ""
    # mock: o "login na Garmin" volta direto para o app, e os dados chegam pelo webhook
    garmin_oauth_mock: bool = False
    # Segredo que a Garmin manda na URL do webhook (?token=...). Sem ele, o webhook recusa tudo.
    garmin_webhook_secret: str = ""
    # Para onde o navegador volta depois do login na Garmin
    frontend_url: str = "/"

    @model_validator(mode="after")
    def _validar(self):
        if self.justrun_mode == "local":
            if not self.database_url:
                self.database_url = f"sqlite:///{LOCAL_DB_PATH}"
            if not self.database_url.startswith("sqlite"):
                raise ValueError("JUSTRUN_MODE=local só aceita banco SQLite (o modo local não tem login)")
        else:
            faltando = [n for n in ("database_url", "supabase_url", "supabase_anon_key") if not getattr(self, n)]
            if faltando:
                raise ValueError(f"JUSTRUN_MODE=supabase exige: {', '.join(n.upper() for n in faltando)}")
            # Só a origem: o painel do Supabase mostra a URL com /rest/v1/, e com ela o login
            # responde "invalid path specified in request URL"
            u = urlsplit(self.supabase_url.strip())
            self.supabase_url = f"{u.scheme}://{u.netloc}" if u.netloc else self.supabase_url.strip()
            if self.database_url.startswith("postgres://"):
                self.database_url = "postgresql://" + self.database_url[len("postgres://"):]
            if self.database_url.startswith("postgresql://"):
                self.database_url = "postgresql+psycopg://" + self.database_url[len("postgresql://"):]
        return self

    @property
    def is_local(self) -> bool:
        return self.justrun_mode == "local"

    @property
    def garmin_chave_do_servidor(self) -> str:
        """A chave do .env, se puder ser usada (só no modo local: o servidor é do próprio dono)."""
        k = self.garmin_api_key.strip()
        return k if self.is_local and k and k != "coloque_sua_chave_aqui" else ""

    @property
    def garmin_oauth_disponivel(self) -> bool:
        return self.garmin_oauth_mock or bool(self.garmin_oauth_client_id)

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
