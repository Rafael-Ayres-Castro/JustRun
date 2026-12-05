import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.db.engine import get_engine

# Variáveis que os testes controlam, para o .env real nunca influenciar o resultado
_VARS = ("JUSTRUN_MODE", "DATABASE_URL", "SUPABASE_URL", "SUPABASE_ANON_KEY",
         "SUPABASE_JWT_SECRET", "TOKEN_ENCRYPTION_KEY", "CORS_ORIGINS", "SERVE_FRONTEND", "DEFAULT_TIMEZONE",
         "GARMIN_API_KEY", "GARMIN_OAUTH_CLIENT_ID", "GARMIN_OAUTH_CLIENT_SECRET", "GARMIN_OAUTH_REDIRECT_URI",
         "GARMIN_OAUTH_MOCK", "GARMIN_WEBHOOK_SECRET", "FRONTEND_URL")


@pytest.fixture
def make_client(monkeypatch, tmp_path):
    """Cria um TestClient com o ambiente pedido e um SQLite temporário."""

    def _make(**env) -> TestClient:
        base = {"JUSTRUN_MODE": "local", "DATABASE_URL": f"sqlite:///{tmp_path / 'test.db'}",
                "SUPABASE_URL": "", "SUPABASE_ANON_KEY": "", "SUPABASE_JWT_SECRET": "",
                "TOKEN_ENCRYPTION_KEY": "", "CORS_ORIGINS": "", "SERVE_FRONTEND": "false",
                "DEFAULT_TIMEZONE": "America/Sao_Paulo",
                # Garmin: os testes nunca falam com a Garmin de verdade (a chave do .env fica de fora)
                "GARMIN_API_KEY": "", "GARMIN_OAUTH_CLIENT_ID": "", "GARMIN_OAUTH_CLIENT_SECRET": "",
                "GARMIN_OAUTH_REDIRECT_URI": "", "GARMIN_OAUTH_MOCK": "false", "GARMIN_WEBHOOK_SECRET": "",
                "FRONTEND_URL": "/"}
        base.update(env)
        for k in _VARS:
            monkeypatch.setenv(k, base[k])
        get_settings.cache_clear()
        get_engine.cache_clear()
        from app.main import create_app
        return TestClient(create_app())

    yield _make
    get_settings.cache_clear()
    get_engine.cache_clear()
