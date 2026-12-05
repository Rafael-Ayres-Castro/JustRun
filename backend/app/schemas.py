import uuid
from typing import Literal

from pydantic import BaseModel


class AppConfig(BaseModel):
    """O que o frontend precisa saber antes de qualquer login."""
    mode: Literal["local", "supabase"]
    supabase_url: str | None = None
    supabase_anon_key: str | None = None


class Profile(BaseModel):
    id: uuid.UUID
    email: str | None = None
    display_name: str | None = None
    birth_year: int | None = None
    max_hr: int | None = None
    resting_hr: int | None = None
    weekly_goal_km: float | None = None
