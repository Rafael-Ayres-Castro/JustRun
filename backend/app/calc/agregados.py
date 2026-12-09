"""Agregados sobre listas de corridas: totais, semanas, baldes da evolução e projeção.

As corridas são dicts com `started_at` (datetime com fuso), `distance_m`, `duration_s` e
`run_type`. "Dia" e "semana" são sempre no fuso do usuário (`tz`), e a semana começa na
segunda-feira.
"""

from collections.abc import Sequence
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from app.calc.metricas import ritmo

MESES_CURTOS = ("jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez")
DIAS_CURTOS = ("Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom")  # date.weekday()


def dia_local(dt: datetime, tz: ZoneInfo) -> date:
    return dt.astimezone(tz).date()


def inicio_semana(d: date) -> date:
    return d - timedelta(days=d.weekday())


def meia_noite(d: date, tz: ZoneInfo) -> datetime:
    """Início do dia `d` no fuso do usuário, como datetime com fuso."""
    return datetime(d.year, d.month, d.day, tzinfo=tz)


def soma_meses(d: date, n: int) -> date:
    """Primeiro dia do mês `n` meses depois do mês de `d`."""
    m = d.month - 1 + n
    return date(d.year + m // 12, m % 12 + 1, 1)


# ---------------------------------------------------------------- totais

def totais(runs: Sequence[dict]) -> dict:
    dist = sum(r["distance_m"] for r in runs)
    tempo = sum(r["duration_s"] for r in runs)
    return {"distance_m": dist, "treinos": len(runs), "duration_s": tempo, "pace": ritmo(dist, tempo)}


def agrupar_semanas(runs: Sequence[dict], tz: ZoneInfo) -> list[dict]:
    """Corridas por semana, da mais recente para a mais antiga."""
    grupos: dict[date, list[dict]] = {}
    for r in sorted(runs, key=lambda r: r["started_at"], reverse=True):
        grupos.setdefault(inicio_semana(dia_local(r["started_at"], tz)), []).append(r)
    return [{"inicio": k, "km": sum(r["distance_m"] for r in v) / 1000, "runs": v}
            for k, v in sorted(grupos.items(), reverse=True)]


def km_por_dia(runs: Sequence[dict], tz: ZoneInfo) -> dict[date, float]:
    out: dict[date, float] = {}
    for r in runs:
        d = dia_local(r["started_at"], tz)
        out[d] = out.get(d, 0.0) + r["distance_m"] / 1000
    return out


# ---------------------------------------------------------------- evolução

def baldes(periodo: str, hoje: date) -> list[tuple[date, date, str]]:
    """Intervalos [ini, fim) do gráfico de volume: 12 semanas (3M) ou 6/12 meses."""
    out = []
    if periodo == "3M":
        seg = inicio_semana(hoje)
        for i in range(11, -1, -1):
            ini = seg - timedelta(weeks=i)
            fim = ini + timedelta(days=7)
            virada = next((ini + timedelta(days=j) for j in range(7) if (ini + timedelta(days=j)).day == 1), None)
            out.append((ini, fim, MESES_CURTOS[virada.month - 1] if virada else ""))
        return out
    n = 6 if periodo == "6M" else 12
    for i in range(n - 1, -1, -1):
        ini = soma_meses(hoje, -i)
        rot = MESES_CURTOS[ini.month - 1]
        out.append((ini, soma_meses(ini, 1), rot[0] if n == 12 else rot))
    return out


def volume_e_ritmo(runs: Sequence[dict], intervalos: Sequence[tuple[date, date, str]], tz: ZoneInfo) -> list[dict]:
    """Km e ritmo médio de cada balde. O ritmo ignora os treinos de velocidade (os tiros distorcem a média)
    e repete o do balde anterior quando não houve corrida."""
    pontos = []
    ultimo = None
    for ini, fim, rot in intervalos:
        rs = [r for r in runs if ini <= dia_local(r["started_at"], tz) < fim]
        sem_tiro = [r for r in rs if r["run_type"] != "velocidade"]
        d = sum(r["distance_m"] for r in sem_tiro)
        t = sum(r["duration_s"] for r in sem_tiro)
        ultimo = ritmo(d, t) or ultimo
        pontos.append({"rotulo": rot, "km": sum(r["distance_m"] for r in rs) / 1000,
                       "ritmo": ultimo, "d": d, "t": t})
    return pontos


def projetar(historico: Sequence[float], n: int = 6, amortecimento: float = 0.85) -> list[float]:
    """Continua a tendência do histórico por `n` meses.

    A inclinação vem de uma regressão linear; cada mês projetado ganha só `amortecimento`
    do ganho do mês anterior, porque a melhora desacelera perto do limite.
    """
    if not historico:
        return []
    k = len(historico)
    if k < 2:
        return [historico[-1]] * n
    mx = (k - 1) / 2
    my = sum(historico) / k
    inclinacao = sum((i - mx) * (v - my) for i, v in enumerate(historico)) / sum((i - mx) ** 2 for i in range(k))
    out, v, passo = [], historico[-1], inclinacao
    for _ in range(n):
        v += passo
        passo *= amortecimento
        out.append(v)
    return out


def progresso(inicial: float | None, atual: float | None, alvo: float) -> float:
    """Fração do caminho entre a previsão de quando a meta foi criada e a meta (0 a 1)."""
    if inicial is None or atual is None:
        return 0.0
    if atual <= alvo:
        return 1.0
    if inicial <= alvo:
        return 0.0
    return max(0.0, min(1.0, (inicial - atual) / (inicial - alvo)))


def prazo_rotulo(d: date | None) -> str:
    """30/06/2027 → "meados de 2027"."""
    if d is None:
        return ""
    parte = "início" if d.month <= 4 else "meados" if d.month <= 8 else "fim"
    return f"{parte} de {d.year}"
