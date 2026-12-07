import sqlalchemy as sa
from fastapi import APIRouter, Depends
from sqlalchemy.engine import Connection

from app.auth import CurrentUser, get_current_user
from app.config import Settings, get_settings
from app.db.engine import get_engine
from app.deps import get_conn
from app.repo import planos
from app.repo import profiles as profiles_repo
from app.schemas import AppConfig, Profile

router = APIRouter(prefix="/api")


@router.get("/health")
def health():
    with get_engine().connect() as conn:
        conn.execute(sa.text("select 1"))
    return {"ok": True, "db": get_engine().dialect.name}


@router.get("/config", response_model=AppConfig)
def config(settings: Settings = Depends(get_settings)):
    if settings.is_local:
        return AppConfig(mode="local")
    # A anon key é pública por definição (vai para o navegador); o RLS é quem protege os dados
    return AppConfig(mode="supabase", supabase_url=settings.supabase_url,
                     supabase_anon_key=settings.supabase_anon_key)


@router.get("/me", response_model=Profile)
def me(user: CurrentUser = Depends(get_current_user), conn: Connection = Depends(get_conn, scope="function"),
       settings: Settings = Depends(get_settings)):
    nome = None if settings.is_local else (user.email or "").split("@")[0] or None
    perfil = profiles_repo.get_or_create(conn, user.id, nome)
    g = planos.conexao_garmin(conn, user.id)
    sincroniza = g is not None and g["method"] in ("personal_api", "oauth")
    return Profile(**perfil, email=user.email, garmin_conectado=sincroniza)
