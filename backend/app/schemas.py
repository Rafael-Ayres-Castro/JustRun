import re
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

RunType = Literal["regenerativo", "leve", "longao", "tempo", "intervalado", "prova"]
Visibilidade = Literal["public", "followers", "private"]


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
    garmin_conectado: bool = False  # tem de onde sincronizar (o botão central vira "Sincronizar")


class _Entrada(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


def _nao_no_futuro(v: datetime) -> datetime:
    if v.tzinfo is None:
        raise ValueError("informe a data com fuso (ISO 8601)")
    if v > datetime.now(timezone.utc) + timedelta(minutes=10):
        raise ValueError("a data não pode estar no futuro")
    return v


class ProfilePatch(_Entrada):
    display_name: str | None = Field(None, max_length=60)
    birth_year: int | None = Field(None, ge=1900, le=2100)
    max_hr: int | None = Field(None, ge=100, le=240)
    resting_hr: int | None = Field(None, ge=25, le=120)
    weekly_goal_km: float | None = Field(None, ge=0, le=500)


# ---------------------------------------------------------------- corridas

class RunIn(_Entrada):
    """Treino lançado à mão."""
    started_at: datetime
    distance_m: float = Field(gt=0, le=300_000)
    duration_s: int = Field(gt=0, le=7 * 86400)
    run_type: RunType = "leve"
    title: str | None = Field(None, max_length=120)
    avg_hr: int | None = Field(None, ge=20, le=250)
    planned_workout_id: uuid.UUID | None = None

    _data = field_validator("started_at")(_nao_no_futuro)

    @model_validator(mode="after")
    def _ritmo_plausivel(self):
        pace = self.duration_s / (self.distance_m / 1000)
        if not 120 <= pace <= 1200:
            raise ValueError("distância e tempo não batem (ritmo fora de 2'00\" a 20'00\"/km)")
        return self


class RunPatch(_Entrada):
    started_at: datetime | None = None
    distance_m: float | None = Field(None, gt=0, le=300_000)
    duration_s: int | None = Field(None, gt=0, le=7 * 86400)
    run_type: RunType | None = None
    title: str | None = Field(None, max_length=120)
    avg_hr: int | None = Field(None, ge=20, le=250)
    # nula = segue a padrão do perfil público
    visibility: Visibilidade | None = None

    @field_validator("started_at")
    @classmethod
    def _data(cls, v):
        return None if v is None else _nao_no_futuro(v)


Ponto = tuple[float, float, float]  # lat, lon, segundos de movimento desde o início


class GpsRunIn(_Entrada):
    """Corrida gravada pelo GPS do celular.

    `id` é gerado no aparelho: se a resposta se perder e o app reenviar, a corrida não duplica.
    `trechos` são os pedaços entre pausas; o tempo de cada ponto já desconta as pausas.
    """
    id: uuid.UUID
    started_at: datetime
    run_type: RunType = "leve"
    title: str | None = Field(None, max_length=120)
    planned_workout_id: uuid.UUID | None = None
    trechos: list[list[Ponto]] = Field(max_length=500)
    duration_s: int = Field(gt=0, le=2 * 86400)
    elapsed_s: int | None = Field(None, gt=0, le=3 * 86400)

    _data = field_validator("started_at")(_nao_no_futuro)

    @field_validator("trechos")
    @classmethod
    def _limites(cls, v):
        if sum(len(t) for t in v) > 100_000:
            raise ValueError("pontos demais")
        for t in v:
            for lat, lon, s in t:
                if not (-90 <= lat <= 90 and -180 <= lon <= 180 and s >= 0):
                    raise ValueError("ponto inválido")
        return v


class NoteIn(_Entrada):
    effort: int | None = Field(None, ge=1, le=10)
    feel_tags: list[str] = Field(default_factory=list, max_length=20)
    sleep_hours: float | None = Field(None, ge=0, le=24)
    weight_kg: float | None = Field(None, ge=20, le=300)
    temperature_c: float | None = Field(None, ge=-40, le=60)
    notes: str | None = Field(None, max_length=5000)
    shoe_id: uuid.UUID | None = None

    @field_validator("feel_tags")
    @classmethod
    def _tags(cls, v):
        limpas = []
        for t in v:
            t = t.strip()
            if not t or len(t) > 40:
                raise ValueError("cada sensação deve ter de 1 a 40 caracteres")
            if t not in limpas:
                limpas.append(t)
        return limpas


# ---------------------------------------------------------------- tênis, metas, planejados

class ShoeIn(_Entrada):
    name: str = Field(min_length=1, max_length=80)
    initial_km: float = Field(0, ge=0, le=10_000)
    limit_km: float = Field(700, gt=0, le=10_000)
    retired: bool = False


class ShoePatch(_Entrada):
    name: str | None = Field(None, min_length=1, max_length=80)
    initial_km: float | None = Field(None, ge=0, le=10_000)
    limit_km: float | None = Field(None, gt=0, le=10_000)
    retired: bool | None = None


GoalKind = Literal["race_time", "weekly_distance", "pace", "long_run"]


class GoalIn(_Entrada):
    """race_time: distância + tempo; weekly_distance: km/semana; pace: ritmo médio (s/km);
    long_run: distância numa corrida só (em race_distance_m)."""
    kind: GoalKind
    title: str | None = Field(None, max_length=120)
    race_distance_m: float | None = Field(None, gt=0, le=300_000)
    target_time_s: int | None = Field(None, gt=0)
    weekly_km: float | None = Field(None, gt=0, le=500)
    target_pace_s: float | None = Field(None, ge=120, le=900)
    target_date: date | None = None
    active: bool = True

    @model_validator(mode="after")
    def _campos_do_tipo(self):
        if self.kind == "race_time" and not (self.race_distance_m and self.target_time_s):
            raise ValueError("meta de prova precisa de distância e tempo")
        if self.kind == "weekly_distance" and not self.weekly_km:
            raise ValueError("meta semanal precisa de km")
        if self.kind == "pace" and not self.target_pace_s:
            raise ValueError("meta de ritmo precisa do ritmo alvo")
        if self.kind == "long_run" and not self.race_distance_m:
            raise ValueError("meta de longão precisa da distância")
        return self


class GoalPatch(_Entrada):
    title: str | None = Field(None, max_length=120)
    race_distance_m: float | None = Field(None, gt=0, le=300_000)
    target_time_s: int | None = Field(None, gt=0)
    weekly_km: float | None = Field(None, gt=0, le=500)
    target_pace_s: float | None = Field(None, ge=120, le=900)
    target_date: date | None = None
    active: bool | None = None


class PlannedIn(_Entrada):
    scheduled_for: datetime
    run_type: RunType = "leve"
    title: str = Field(min_length=1, max_length=120)
    target_distance_m: float | None = Field(None, gt=0, le=300_000)
    target_pace_min_s: float | None = Field(None, gt=0)
    target_pace_max_s: float | None = Field(None, gt=0)
    location: str | None = Field(None, max_length=120)
    notes: str | None = Field(None, max_length=2000)

    @model_validator(mode="after")
    def _faixa(self):
        a, b = self.target_pace_min_s, self.target_pace_max_s
        if a and b and a > b:
            raise ValueError("o ritmo mínimo deve ser menor que o máximo")
        return self


class PlannedPatch(_Entrada):
    scheduled_for: datetime | None = None
    run_type: RunType | None = None
    title: str | None = Field(None, min_length=1, max_length=120)
    target_distance_m: float | None = Field(None, gt=0, le=300_000)
    target_pace_min_s: float | None = Field(None, gt=0)
    target_pace_max_s: float | None = Field(None, gt=0)
    location: str | None = Field(None, max_length=120)
    notes: str | None = Field(None, max_length=2000)

    @model_validator(mode="after")
    def _faixa(self):
        a, b = self.target_pace_min_s, self.target_pace_max_s
        if a and b and a > b:
            raise ValueError("o ritmo mínimo deve ser menor que o máximo")
        return self


class MoverIn(_Entrada):
    """Arrastar no plano: o planejado (com a corrida que o cumpriu, se houver) ou uma corrida
    fora do plano vai para `dia`, no mesmo horário local."""
    dia: date
    planejado: uuid.UUID | None = None
    corrida: uuid.UUID | None = None

    @model_validator(mode="after")
    def _algum(self):
        if not self.planejado and not self.corrida:
            raise ValueError("informe o planejado ou a corrida")
        return self


class CopiarSemanaIn(_Entrada):
    """Copia os treinos da semana `de` (segunda-feira) para cada semana de `para`, no mesmo
    dia da semana e horário. Dias que já têm treino planejado ficam como estão."""
    de: date
    para: list[date] = Field(min_length=1, max_length=8)


class PlanoIn(_Entrada):
    """Plano de prova a partir de um modelo. A prova é o domingo da última semana."""
    modelo: Literal["meia_27"] = "meia_27"
    race_date: date
    target_time_s: int = Field(ge=55 * 60, le=4 * 3600)
    substituir: bool = True  # apaga os planejados avulsos por fazer nas datas do plano


class PlanoPatch(_Entrada):
    race_date: date | None = None
    target_time_s: int | None = Field(None, ge=55 * 60, le=4 * 3600)
    # resultado digitado de um teste ({"5k": 1230}); None volta ao que veio da corrida
    testes: dict[Literal["5k", "10k", "15k"], int | None] | None = None

    @field_validator("testes")
    @classmethod
    def _tempos(cls, v):
        for t in (v or {}).values():
            if t is not None and not 6 * 60 <= t <= 3 * 3600:
                raise ValueError("tempo de teste fora do esperado")
        return v


class GerarPlanoIn(_Entrada):
    """Pedido para a IA montar um plano (ainda não implementado: a rota responde 501)."""
    distancia: Literal["5k", "10k", "meia", "maratona"]
    race_date: date
    target_time_s: int | None = Field(None, gt=0)
    dias_por_semana: int = Field(4, ge=2, le=7)
    km_semana_atual: float | None = Field(None, ge=0, le=300)
    observacoes: str | None = Field(None, max_length=2000)


OpcaoGarmin = Literal["auto", "health", "plans", "live", "strava"]


class GarminOpcoesIn(_Entrada):
    opcoes: dict[OpcaoGarmin, bool]


class GarminConectarIn(_Entrada):
    """Conectar pela Personal API: a chave colada no app ou, no modo local, a do .env."""
    api_key: str | None = Field(None, min_length=8, max_length=4000)
    usar_chave_do_servidor: bool = False

    @model_validator(mode="after")
    def _uma_chave(self):
        if not self.api_key and not self.usar_chave_do_servidor:
            raise ValueError("cole a chave da API pessoal do Garmin")
        return self


# ---------------------------------------------------------------- social

class PerfilPublicoPatch(_Entrada):
    handle: str | None = Field(None, min_length=3, max_length=24)
    display_name: str | None = Field(None, max_length=60)
    bio: str | None = Field(None, max_length=160)
    city: str | None = Field(None, max_length=60)
    default_visibility: Visibilidade | None = None
    approve_followers: bool | None = None
    hide_route_ends: bool | None = None

    @field_validator("handle")
    @classmethod
    def _handle(cls, v):
        if v is None:
            return v
        v = v.lower().lstrip("@")
        if not re.fullmatch(r"[a-z0-9_.]{3,24}", v):
            raise ValueError("o @ usa de 3 a 24 letras sem acento, números, ponto ou _")
        return v

    @field_validator("display_name", "bio", "city")
    @classmethod
    def _vazio_e_nulo(cls, v):
        return v or None


class ComentarioIn(_Entrada):
    texto: str = Field(min_length=1, max_length=500)
