import time
import uuid

import jwt
import pytest

from app.config import LOCAL_USER_ID, Settings

SEGREDO = "segredo-de-teste-com-mais-de-32-caracteres"


def token(sub: str, *, segredo: str = SEGREDO, exp_em: int = 3600, aud: str = "authenticated") -> str:
    agora = int(time.time())
    return jwt.encode({"sub": sub, "email": "corredor@example.com", "aud": aud, "role": "authenticated",
                       "iat": agora, "exp": agora + exp_em}, segredo, algorithm="HS256")


# --- modo local ---------------------------------------------------------------

def test_local_dispensa_login(make_client):
    c = make_client()
    assert c.get("/api/config").json() == {"mode": "local", "supabase_url": None, "supabase_anon_key": None}
    r = c.get("/api/me")
    assert r.status_code == 200
    assert r.json()["id"] == LOCAL_USER_ID


def test_local_cria_arquivo_sqlite_com_todas_as_tabelas(make_client, tmp_path):
    c = make_client()
    assert c.get("/api/health").json() == {"ok": True, "db": "sqlite", "faltando": []}
    assert (tmp_path / "test.db").exists()


def test_local_recusa_postgres():
    with pytest.raises(ValueError, match="só aceita banco SQLite"):
        Settings(_env_file=None, justrun_mode="local", database_url="postgresql://x@y/z")


# --- modo supabase -------------------------------------------------------------

def _supabase(make_client):
    return make_client(JUSTRUN_MODE="supabase", SUPABASE_URL="https://exemplo.supabase.co",
                       SUPABASE_ANON_KEY="anon-publica", SUPABASE_JWT_SECRET=SEGREDO)


def test_supabase_config_expoe_so_o_publico(make_client):
    cfg = _supabase(make_client).get("/api/config").json()
    assert cfg == {"mode": "supabase", "supabase_url": "https://exemplo.supabase.co",
                   "supabase_anon_key": "anon-publica"}


def test_supabase_exige_token(make_client):
    assert _supabase(make_client).get("/api/me").status_code == 401


@pytest.mark.parametrize("ruim", [
    token(str(uuid.uuid4()), segredo="outro-segredo-qualquer-com-32-chars!"),
    token(str(uuid.uuid4()), exp_em=-10),
    token(str(uuid.uuid4()), aud="anon"),
    "nao-e-um-jwt",
])
def test_supabase_recusa_token_invalido(make_client, ruim):
    r = _supabase(make_client).get("/api/me", headers={"Authorization": f"Bearer {ruim}"})
    assert r.status_code == 401


def test_supabase_aceita_token_valido_e_isola_usuarios(make_client):
    c = _supabase(make_client)
    a, b = str(uuid.uuid4()), str(uuid.uuid4())
    ra = c.get("/api/me", headers={"Authorization": f"Bearer {token(a)}"})
    rb = c.get("/api/me", headers={"Authorization": f"Bearer {token(b)}"})
    assert ra.status_code == rb.status_code == 200
    assert ra.json()["id"] == a and rb.json()["id"] == b
    assert ra.json()["email"] == "corredor@example.com"


def test_supabase_exige_variaveis():
    with pytest.raises(ValueError, match="SUPABASE_URL"):
        Settings(_env_file=None, justrun_mode="supabase", database_url="postgresql://x@y/z")


def test_supabase_normaliza_url_do_postgres():
    s = Settings(_env_file=None, justrun_mode="supabase", database_url="postgres://u:p@h:6543/postgres",
                 supabase_url="https://x.supabase.co", supabase_anon_key="k")
    assert s.database_url == "postgresql+psycopg://u:p@h:6543/postgres"
