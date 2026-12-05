"""Acesso a profiles. Toda consulta filtra por usuário explicitamente:
no SQLite não existe RLS, e no Postgres isso é uma segunda camada de proteção."""

import uuid

import sqlalchemy as sa
from sqlalchemy.engine import Connection

from app.db.schema import profiles


def get_or_create(conn: Connection, user_id: uuid.UUID, display_name: str | None = None) -> dict:
    row = conn.execute(sa.select(profiles).where(profiles.c.id == user_id)).mappings().first()
    if row is None:
        # No Supabase o trigger handle_new_user já cria; isto cobre o modo local e contas antigas
        conn.execute(sa.insert(profiles).values(id=user_id, display_name=display_name))
        row = conn.execute(sa.select(profiles).where(profiles.c.id == user_id)).mappings().one()
    return dict(row)
