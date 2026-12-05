"""O formato comum das atividades e dos dias de saúde, venham de onde vierem.

Cada fonte (arquivo FIT/GPX/TCX, Personal API, webhook do OAuth) entrega `Atividade` e
`DiaSaude`; quem grava no banco (app/garmin_sync.py) não sabe de onde vieram.
"""

from dataclasses import dataclass, field
from datetime import date, datetime

Ponto = tuple[float, float, float]  # lat, lon, segundos de movimento desde o início


@dataclass
class Atividade:
    started_at: datetime  # com fuso (UTC)
    distance_m: float
    duration_s: float  # tempo de movimento (o "Tempo" do relógio, sem as pausas)
    garmin_activity_id: int | None = None
    elapsed_s: float | None = None
    title: str | None = None
    esporte: str | None = None  # "running", "trail_running", "treadmill_running"…
    prova: bool = False  # o Garmin marcou como prova (eventType "race")
    avg_hr: int | None = None
    max_hr: int | None = None
    avg_cadence: int | None = None  # passos por minuto
    elevation_gain_m: float | None = None
    calories: int | None = None
    zonas_garmin_s: list[int] | None = None  # segundos em Z1..Z5 pelas zonas do relógio
    # Pontos com GPS, separados nos trechos entre pausas
    trechos: list[list[Ponto]] = field(default_factory=list)
    # Distância medida pelo relógio × tempo de movimento: dá parciais melhores que o GPS puro
    serie: list[tuple[float, float]] = field(default_factory=list)
    amostras_fc: list[tuple[float, float]] = field(default_factory=list)  # (t de movimento, bpm)
    amostras_alt: list[tuple[float, float]] = field(default_factory=list)  # (t de movimento, m)
    aparelho: str | None = None
    origem: str = ""  # "fit", "gpx", "tcx", "resumo" (só os totais, sem pontos)

    @property
    def e_corrida(self) -> bool:
        return self.esporte is None or "run" in self.esporte or self.esporte in {"corrida", "esteira"}


@dataclass
class DiaSaude:
    day: date
    vo2max: float | None = None
    hrv_ms: float | None = None
    sleep_seconds: int | None = None
    sleep_score: int | None = None
    resting_hr: int | None = None
    training_status: str | None = None
    acute_load: float | None = None
    recovery_hours: float | None = None
    race_predictions: dict | None = None

    def valores(self) -> dict:
        """Só os campos preenchidos: o que a fonte não trouxe não apaga o que já está no banco."""
        campos = ("vo2max", "hrv_ms", "sleep_seconds", "sleep_score", "resting_hr", "training_status",
                  "acute_load", "recovery_hours", "race_predictions")
        return {c: getattr(self, c) for c in campos if getattr(self, c) is not None}
