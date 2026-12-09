"""Progresso das metas de volume, ritmo e longão, semana a semana.

A meta de prova (race_time) usa a previsão de prova e fica em app/telas.py. As outras três
olham as corridas:

- weekly_distance: média de km das últimas 4 semanas completas (a atual ainda está correndo);
- pace: ritmo médio dos últimos 28 dias, sem os treinos de velocidade (os tiros distorcem a média);
- long_run: a corrida mais longa dos últimos 28 dias.

"Inicial" é o mesmo cálculo no dia em que a meta foi criada; serve para medir o caminho já
percorrido e para dizer quanto você evoluiu desde então.
"""

from collections.abc import Sequence
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from app.calc.agregados import dia_local, inicio_semana
from app.calc.metricas import ritmo

JANELA = timedelta(days=28)
SEMANAS_SERIE = 12
# A tendência olha as últimas 8 semanas completas; projeção além de um ano não é previsão
SEMANAS_TENDENCIA = 8
HORIZONTE_SEMANAS = 52

MENOR_MELHOR = {"pace": True, "race_time": True, "weekly_distance": False, "long_run": False}


def _sem_tiro(runs: Sequence[dict]) -> list[dict]:
    return [r for r in runs if r["run_type"] != "velocidade"]


def ritmo_medio(runs: Sequence[dict]) -> float | None:
    rs = _sem_tiro(runs)
    return ritmo(sum(r["distance_m"] for r in rs), sum(r["duration_s"] for r in rs))


def serie_semanal(runs: Sequence[dict], tz: ZoneInfo, hoje: date, n: int = SEMANAS_SERIE) -> list[dict]:
    """As últimas `n` semanas (a última é a atual): km, ritmo sem velocidade e maior corrida."""
    seg = inicio_semana(hoje)
    inicios = [seg - timedelta(weeks=i) for i in range(n - 1, -1, -1)]
    grupos: dict[date, list[dict]] = {i: [] for i in inicios}
    for r in runs:
        s = inicio_semana(dia_local(r["started_at"], tz))
        if s in grupos:
            grupos[s].append(r)
    return [{
        "inicio": i,
        "km": sum(r["distance_m"] for r in grupos[i]) / 1000,
        "ritmo": ritmo_medio(grupos[i]),
        "longao_km": max((r["distance_m"] for r in grupos[i]), default=0) / 1000,
        "treinos": len(grupos[i]),
    } for i in inicios]


def valor_em(kind: str, runs: Sequence[dict], tz: ZoneInfo, quando: datetime) -> float | None:
    """O número que a meta acompanha, medido em `quando` (com as corridas anteriores a ele)."""
    if kind == "weekly_distance":
        seg = inicio_semana(quando.astimezone(tz).date())
        ini = seg - timedelta(weeks=4)
        rs = [r for r in runs if ini <= dia_local(r["started_at"], tz) < seg]
        return sum(r["distance_m"] for r in rs) / 1000 / 4
    rs = [r for r in runs if quando - JANELA <= r["started_at"] < quando]
    if kind == "pace":
        return ritmo_medio(rs)
    if kind == "long_run":
        return max((r["distance_m"] for r in rs), default=0) / 1000 or None
    raise ValueError(kind)


def valores_da_serie(kind: str, semanas: Sequence[dict]) -> list[float | None]:
    if kind == "weekly_distance":
        return [s["km"] for s in semanas]
    if kind == "pace":
        return [s["ritmo"] for s in semanas]
    if kind == "long_run":
        return [s["longao_km"] or None for s in semanas]
    raise ValueError(kind)


def inclinacao(valores: Sequence[float | None]) -> float | None:
    """Regressão linear sobre os pontos que existem (posição = índice). None com menos de 3."""
    pts = [(i, v) for i, v in enumerate(valores) if v is not None]
    if len(pts) < 3:
        return None
    mx = sum(i for i, _ in pts) / len(pts)
    my = sum(v for _, v in pts) / len(pts)
    den = sum((i - mx) ** 2 for i, _ in pts)
    return sum((i - mx) * (v - my) for i, v in pts) / den if den else None


def progresso(kind: str, inicial: float | None, atual: float | None, alvo: float) -> float:
    """0 a 1. Volume e longão: quanto do alvo você já faz. Ritmo e prova (menor é melhor):
    quanto do caminho entre o ponto de partida e o alvo já foi percorrido."""
    if atual is None:
        return 0.0
    if not MENOR_MELHOR[kind]:
        return max(0.0, min(1.0, atual / alvo))
    if atual <= alvo:
        return 1.0
    if inicial is None or inicial <= alvo:
        return 0.0
    return max(0.0, min(1.0, (inicial - atual) / (inicial - alvo)))


def batida(kind: str, atual: float | None, alvo: float) -> bool:
    if atual is None:
        return False
    return atual <= alvo if MENOR_MELHOR[kind] else atual >= alvo


def previsao_semanal(kind: str, serie: Sequence[float | None], atual: float | None, alvo: float,
                     hoje: date) -> date | None:
    """Quando a tendência das últimas semanas completas chega ao alvo (None se não chega)."""
    if atual is None or batida(kind, atual, alvo):
        return None
    passo = inclinacao(serie[-SEMANAS_TENDENCIA - 1:-1])  # a semana atual está pela metade
    if not passo:
        return None
    semanas = (alvo - atual) / passo
    if semanas <= 0 or semanas > HORIZONTE_SEMANAS:
        return None
    return hoje + timedelta(weeks=semanas)


def status(kind: str, atual: float | None, alvo: float, previsto: date | None, prazo: date | None) -> str:
    """batida | no_caminho | atencao | sem_dados."""
    if atual is None:
        return "sem_dados"
    if batida(kind, atual, alvo):
        return "batida"
    if previsto is None:
        return "atencao"
    if prazo is not None and previsto > prazo:
        return "atencao"
    return "no_caminho"


def avaliar(goal: dict, runs: Sequence[dict], tz: ZoneInfo, agora: datetime,
            semanas: Sequence[dict] | None = None) -> dict:
    """Progresso de uma meta weekly_distance, pace ou long_run."""
    kind = goal["kind"]
    alvo = {"weekly_distance": goal["weekly_km"], "pace": goal["target_pace_s"],
            "long_run": (goal["race_distance_m"] or 0) / 1000}[kind]
    hoje = agora.astimezone(tz).date()
    semanas = semanas if semanas is not None else serie_semanal(runs, tz, hoje)
    serie = valores_da_serie(kind, semanas)
    atual = valor_em(kind, runs, tz, agora)
    inicial = valor_em(kind, runs, tz, goal["created_at"])
    previsto = previsao_semanal(kind, serie, atual, alvo, hoje)
    return {
        "alvo": alvo, "atual": atual, "inicial": inicial,
        "progresso": progresso(kind, inicial, atual, alvo),
        "previsto_em": previsto,
        "status": status(kind, atual, alvo, previsto, goal["target_date"]),
        "serie": serie,
        "semana_atual": serie[-1],
    }
