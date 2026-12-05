import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.db.engine import get_engine

# Variáveis que os testes controlam, para o .env real nunca influenciar o resultado
_VARS = ("JUSTRUN_MODE", "DATABASE_URL", "SUPABASE_URL", "SUPABASE_ANON_KEY",
         "SUPABASE_JWT_SECRET", "TOKEN_ENCRYPTION_KEY", "CORS_ORIGINS", "SERVE_FRONTEND", "DEFAULT_TIMEZONE")


@pytest.fixture
def make_client(monkeypatch, tmp_path):
    """Cria um TestClient com o ambiente pedido e um SQLite temporário."""

    def _make(**env) -> TestClient:
        base = {"JUSTRUN_MODE": "local", "DATABASE_URL": f"sqlite:///{tmp_path / 'test.db'}",
                "SUPABASE_URL": "", "SUPABASE_ANON_KEY": "", "SUPABASE_JWT_SECRET": "",
                "TOKEN_ENCRYPTION_KEY": "", "CORS_ORIGINS": "", "SERVE_FRONTEND": "false",
                "DEFAULT_TIMEZONE": "America/Sao_Paulo"}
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
