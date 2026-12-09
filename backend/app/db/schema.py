"""Tabelas em SQLAlchemy Core, usadas nos dois modos.

No Supabase as tabelas são criadas pelas migrations em supabase/migrations/ (com RLS).
No modo local (SQLite) são criadas a partir daqui. O teste test_schema_parity.py
compara as colunas com a migration, para que os dois bancos tenham as mesmas tabelas.
"""

import uuid

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

metadata = sa.MetaData()

JSON = sa.JSON().with_variant(JSONB(), "postgresql")
TS = sa.DateTime(timezone=True)

RUN_TYPES = ("recovery", "longao", "velocidade", "tempo")
RUN_SOURCES = ("manual", "gps", "garmin")
VISIBILIDADES = ("public", "followers", "private")
GOAL_KINDS = ("race_time", "weekly_distance", "pace", "long_run")
PACE_KINDS = ("limite", "alvo", "tiro", "maximo", "ritmo_10k")


def _in(col: str, values: tuple[str, ...]) -> str:
    return f"{col} in ({', '.join(repr(v) for v in values)})"


def _id():
    return sa.Column("id", sa.Uuid, primary_key=True, default=uuid.uuid4)


def _user_id():
    return sa.Column("user_id", sa.Uuid, nullable=False, index=True)


def _now(name: str):
    return sa.Column(name, TS, nullable=False, server_default=sa.func.now())


profiles = sa.Table(
    "profiles", metadata,
    sa.Column("id", sa.Uuid, primary_key=True),
    sa.Column("display_name", sa.Text),
    sa.Column("birth_year", sa.Integer),
    sa.Column("max_hr", sa.Integer),
    sa.Column("resting_hr", sa.Integer),
    sa.Column("weekly_goal_km", sa.Float),
    _now("created_at"),
    _now("updated_at"),
    # migration 20261207000000
    sa.Column("notifications_seen_at", TS),
)

shoes = sa.Table(
    "shoes", metadata,
    _id(),
    _user_id(),
    sa.Column("name", sa.Text, nullable=False),
    sa.Column("initial_km", sa.Float, nullable=False, server_default="0"),
    sa.Column("limit_km", sa.Float, nullable=False, server_default="700"),
    sa.Column("retired", sa.Boolean, nullable=False, server_default=sa.false()),
    _now("created_at"),
)

runs = sa.Table(
    "runs", metadata,
    _id(),
    _user_id(),
    sa.Column("started_at", TS, nullable=False),
    sa.Column("title", sa.Text),
    sa.Column("run_type", sa.Text, nullable=False, server_default="recovery"),
    sa.Column("distance_m", sa.Float, nullable=False),
    sa.Column("duration_s", sa.Integer, nullable=False),
    sa.Column("elapsed_s", sa.Integer),
    sa.Column("avg_pace_s_per_km", sa.Float),
    sa.Column("avg_hr", sa.Integer),
    sa.Column("max_hr", sa.Integer),
    sa.Column("avg_cadence", sa.Integer),
    sa.Column("elevation_gain_m", sa.Float),
    sa.Column("calories", sa.Integer),
    sa.Column("route_polyline", sa.Text),
    sa.Column("hr_zone_seconds", JSON),
    sa.Column("source", sa.Text, nullable=False, server_default="manual"),
    sa.Column("garmin_activity_id", sa.BigInteger),
    _now("created_at"),
    _now("updated_at"),
    # migration 20261207000000: nula = a padrão do perfil público
    sa.Column("visibility", sa.Text),
    sa.UniqueConstraint("user_id", "garmin_activity_id"),
    sa.CheckConstraint(f"visibility is null or {_in('visibility', VISIBILIDADES)}", name="runs_visibility_check"),
    sa.CheckConstraint(_in("run_type", RUN_TYPES), name="runs_run_type_check"),
    sa.CheckConstraint(_in("source", RUN_SOURCES), name="runs_source_check"),
    sa.CheckConstraint("distance_m >= 0", name="runs_distance_check"),
    sa.CheckConstraint("duration_s >= 0", name="runs_duration_check"),
)

run_splits = sa.Table(
    "run_splits", metadata,
    _id(),
    sa.Column("run_id", sa.Uuid, sa.ForeignKey("runs.id", ondelete="CASCADE"), nullable=False),
    _user_id(),
    sa.Column("split_index", sa.Integer, nullable=False),
    sa.Column("distance_m", sa.Float, nullable=False),
    sa.Column("duration_s", sa.Float, nullable=False),
    sa.Column("avg_hr", sa.Integer),
    sa.Column("elevation_change_m", sa.Float),
    sa.UniqueConstraint("run_id", "split_index"),
)

run_notes = sa.Table(
    "run_notes", metadata,
    sa.Column("run_id", sa.Uuid, sa.ForeignKey("runs.id", ondelete="CASCADE"), primary_key=True),
    _user_id(),
    sa.Column("effort", sa.Integer),
    sa.Column("feel_tags", JSON, nullable=False, default=list),
    sa.Column("sleep_hours", sa.Float),
    sa.Column("weight_kg", sa.Float),
    sa.Column("temperature_c", sa.Float),
    sa.Column("notes", sa.Text),
    sa.Column("shoe_id", sa.Uuid, sa.ForeignKey("shoes.id", ondelete="SET NULL")),
    _now("updated_at"),
    sa.CheckConstraint("effort between 1 and 10", name="run_notes_effort_check"),
)

goals = sa.Table(
    "goals", metadata,
    _id(),
    _user_id(),
    sa.Column("kind", sa.Text, nullable=False),
    sa.Column("title", sa.Text),
    sa.Column("race_distance_m", sa.Float),
    sa.Column("target_time_s", sa.Integer),
    sa.Column("weekly_km", sa.Float),
    sa.Column("target_date", sa.Date),
    sa.Column("active", sa.Boolean, nullable=False, server_default=sa.true()),
    _now("created_at"),
    sa.Column("target_pace_s", sa.Float),
    sa.Column("achieved_at", TS),
    sa.CheckConstraint(_in("kind", GOAL_KINDS), name="goals_kind_check"),
)

# migration 20261209000000: plano de prova (os treinos dele ficam em planned_workouts)
training_plans = sa.Table(
    "training_plans", metadata,
    _id(),
    _user_id(),
    sa.Column("title", sa.Text, nullable=False),
    sa.Column("template", sa.Text),
    sa.Column("race_distance_m", sa.Float, nullable=False),
    sa.Column("target_time_s", sa.Integer, nullable=False),
    sa.Column("start_date", sa.Date, nullable=False),
    sa.Column("race_date", sa.Date, nullable=False),
    sa.Column("goal_id", sa.Uuid, sa.ForeignKey("goals.id", ondelete="SET NULL")),
    sa.Column("weeks", JSON, nullable=False, default=list),
    sa.Column("tests", JSON, nullable=False, default=dict),
    sa.Column("active", sa.Boolean, nullable=False, server_default=sa.true()),
    _now("created_at"),
    _now("updated_at"),
    sa.CheckConstraint("race_date > start_date", name="training_plans_dates_check"),
)

planned_workouts = sa.Table(
    "planned_workouts", metadata,
    _id(),
    _user_id(),
    sa.Column("scheduled_for", TS, nullable=False),
    sa.Column("run_type", sa.Text, nullable=False, server_default="recovery"),
    sa.Column("title", sa.Text, nullable=False),
    sa.Column("target_distance_m", sa.Float),
    sa.Column("target_pace_min_s", sa.Float),
    sa.Column("target_pace_max_s", sa.Float),
    sa.Column("location", sa.Text),
    sa.Column("notes", sa.Text),
    sa.Column("completed_run_id", sa.Uuid, sa.ForeignKey("runs.id", ondelete="SET NULL")),
    sa.Column("sent_to_watch_at", TS),
    _now("created_at"),
    # migration 20261209000000
    sa.Column("plan_id", sa.Uuid, sa.ForeignKey("training_plans.id", ondelete="CASCADE"), index=True),
    sa.Column("plan_week", sa.Integer),
    sa.Column("pace_kind", sa.Text),
    sa.Column("pace_offset_s", sa.Float),
    # migration 20261211000000: o teste do plano que este treino é ("5k", "10k", "15k" ou "prova")
    sa.Column("test_key", sa.Text),
    sa.CheckConstraint(_in("run_type", RUN_TYPES), name="planned_workouts_run_type_check"),
    sa.CheckConstraint(f"pace_kind is null or {_in('pace_kind', PACE_KINDS)}", name="planned_workouts_pace_kind_check"),
)

garmin_connections = sa.Table(
    "garmin_connections", metadata,
    sa.Column("user_id", sa.Uuid, primary_key=True),
    sa.Column("method", sa.Text, nullable=False),
    sa.Column("api_key_enc", sa.Text),
    sa.Column("access_token_enc", sa.Text),
    sa.Column("refresh_token_enc", sa.Text),
    sa.Column("token_expires_at", TS),
    sa.Column("garmin_user_id", sa.Text),
    sa.Column("device_name", sa.Text),
    sa.Column("settings", JSON, nullable=False, default=dict),
    sa.Column("last_sync_at", TS),
    sa.Column("last_sync_status", sa.Text),
    _now("created_at"),
    _now("updated_at"),
    sa.CheckConstraint("method in ('personal_api', 'oauth', 'file')", name="garmin_connections_method_check"),
    # migration 20261206000000: uma conta Garmin, um usuário (o webhook acha o dono por ela)
    sa.Index("garmin_connections_garmin_user_key", "garmin_user_id", unique=True,
             sqlite_where=sa.text("garmin_user_id is not null"),
             postgresql_where=sa.text("garmin_user_id is not null")),
)

health_metrics = sa.Table(
    "health_metrics", metadata,
    _id(),
    _user_id(),
    sa.Column("day", sa.Date, nullable=False),
    sa.Column("vo2max", sa.Float),
    sa.Column("hrv_ms", sa.Float),
    sa.Column("sleep_seconds", sa.Integer),
    sa.Column("sleep_score", sa.Integer),
    sa.Column("resting_hr", sa.Integer),
    sa.Column("training_status", sa.Text),
    sa.Column("acute_load", sa.Float),
    sa.Column("recovery_hours", sa.Float),
    sa.Column("race_predictions", JSON),
    sa.Column("source", sa.Text, nullable=False, server_default="garmin"),
    _now("updated_at"),
    sa.UniqueConstraint("user_id", "day"),
)


# ---------------------------------------------------------------- social (migration 20261207000000)

public_profiles = sa.Table(
    "public_profiles", metadata,
    sa.Column("user_id", sa.Uuid, primary_key=True),
    sa.Column("handle", sa.Text, nullable=False, unique=True),
    sa.Column("display_name", sa.Text),
    sa.Column("bio", sa.Text),
    sa.Column("city", sa.Text),
    sa.Column("default_visibility", sa.Text, nullable=False, server_default="followers"),
    sa.Column("approve_followers", sa.Boolean, nullable=False, server_default=sa.true()),
    sa.Column("hide_route_ends", sa.Boolean, nullable=False, server_default=sa.true()),
    _now("created_at"),
    _now("updated_at"),
    sa.CheckConstraint(_in("default_visibility", VISIBILIDADES), name="public_profiles_visibility_check"),
)

follows = sa.Table(
    "follows", metadata,
    sa.Column("follower_id", sa.Uuid, primary_key=True),
    sa.Column("followee_id", sa.Uuid, primary_key=True),
    sa.Column("status", sa.Text, nullable=False, server_default="pending"),
    _now("created_at"),
    sa.CheckConstraint("status in ('pending', 'accepted')", name="follows_status_check"),
    sa.CheckConstraint("follower_id <> followee_id", name="follows_self_check"),
    sa.Index("follows_followee_idx", "followee_id", "status"),
)

kudos = sa.Table(
    "kudos", metadata,
    sa.Column("run_id", sa.Uuid, sa.ForeignKey("runs.id", ondelete="CASCADE"), primary_key=True),
    sa.Column("user_id", sa.Uuid, primary_key=True, index=True),
    _now("created_at"),
)

comments = sa.Table(
    "comments", metadata,
    _id(),
    sa.Column("run_id", sa.Uuid, sa.ForeignKey("runs.id", ondelete="CASCADE"), nullable=False),
    _user_id(),
    sa.Column("body", sa.Text, nullable=False),
    _now("created_at"),
    sa.Index("comments_run_idx", "run_id", "created_at"),
)
