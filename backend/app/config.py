"""Configuração lida do ambiente ou do .env na raiz do repositório."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[2]
LOCAL_DB_PATH = REPO_ROOT / "backend" / "data" / "justrun.db"

# Usuário fixo do modo local (não existe login no terminal)
LOCAL_USER_ID = "00000000-0000-4000-8000-000000000001"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=REPO_ROOT / ".env", extra="ignore")

    # local: SQLite em arquivo, sem login. supabase: Postgres do Supabase + login por magic link.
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
            if self.database_url.startswith("postgres://"):
                self.database_url = "postgresql://" + self.database_url[len("postgres://"):]
            if self.database_url.startswith("postgresql://"):
                self.database_url = "postgresql+psycopg://" + self.database_url[len("postgresql://"):]
        return self

    @property
    def is_local(self) -> bool:
        return self.justrun_mode == "local"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
