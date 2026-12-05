"""Métricas de uma corrida: ritmo, parciais, melhor trecho, previsão de prova, zonas de FC
e comparação com o treino parecido anterior."""

import bisect
from collections.abc import Sequence

from app.calc.geo import haversine

MEIA_M = 21097.5
MARATONA_M = 42195.0

# Velocidade acima da qual um salto entre dois pontos de GPS é erro (9 m/s ≈ 1'51"/km)
VELOCIDADE_MAX_MS = 9.0
# A última parcial só entra se tiver pelo menos isto (evita "0,02 km" no fim)
PARCIAL_MINIMA_M = 50.0


def ritmo(distance_m: float | None, duration_s: float | None) -> float | None:
    """Segundos por km; None se não dá para calcular."""
    if not distance_m or not duration_s or distance_m <= 0 or duration_s <= 0:
        return None
    return duration_s / (distance_m / 1000)


# ---------------------------------------------------------------- GPS → série distância × tempo

def filtrar_saltos(trecho: Sequence[Sequence[float]], vmax: float = VELOCIDADE_MAX_MS) -> list[tuple]:
    """Descarta pontos que exigiriam velocidade impossível desde o último ponto aceito.

    Cada ponto é (lat, lon, t) com t em segundos de movimento. Pontos fora de ordem no tempo
    também saem.
    """
    out: list[tuple] = []
    for p in trecho:
        if not out:
            out.append(tuple(p[:3]))
            continue
        ult = out[-1]
        dt = p[2] - ult[2]
        if dt <= 0:
            continue
        if haversine(ult, p) / dt > vmax:
            continue
        out.append(tuple(p[:3]))
    return out


def serie_de_trechos(trechos: Sequence[Sequence[Sequence[float]]]) -> list[tuple[float, float]]:
    """Série acumulada [(distância_m, t_s)] a partir dos trechos entre pausas.

    A distância entre o fim de um trecho e o começo do seguinte não conta (a pessoa estava
    parada ou andando com o relógio pausado); o tempo é o de movimento, que o cliente já
    descontou das pausas.
    """
    serie: list[tuple[float, float]] = []
    d = 0.0
    for trecho in trechos:
        pts = filtrar_saltos(trecho)
        for i, p in enumerate(pts):
            if i:
                d += haversine(pts[i - 1], p)
            if serie and p[2] <= serie[-1][1]:
                continue
            serie.append((d, float(p[2])))
    return serie


def parciais_de_serie(serie: Sequence[tuple[float, float]], minimo_ultima: float = PARCIAL_MINIMA_M) -> list[dict]:
    """Parciais por km, interpolando o instante em que cada km fecha."""
    if len(serie) < 2:
        return []
    ds = [p[0] for p in serie]
    ts = [p[1] for p in serie]

    def tempo_em(dist: float) -> float:
        i = bisect.bisect_left(ds, dist)
        if i <= 0:
            return ts[0]
        if i >= len(ds):
            return ts[-1]
        d0, d1 = ds[i - 1], ds[i]
        f = (dist - d0) / (d1 - d0) if d1 > d0 else 0
        return ts[i - 1] + f * (ts[i] - ts[i - 1])

    total = ds[-1]
    out = []
    marco, t_ant, idx = 1000.0, ts[0], 1
    while marco <= total:
        t = tempo_em(marco)
        if t > t_ant:
            out.append({"split_index": idx, "distance_m": 1000.0, "duration_s": t - t_ant})
            idx += 1
        t_ant = t
        marco += 1000
    resto = total - (marco - 1000)
    if resto >= minimo_ultima and ts[-1] > t_ant:
        out.append({"split_index": idx, "distance_m": resto, "duration_s": ts[-1] - t_ant})
    return out


# ---------------------------------------------------------------- melhor trecho contínuo

def melhor_trecho(parciais: Sequence[dict], distancia_m: float) -> float | None:
    """Menor tempo para cobrir `distancia_m` contínuos dentro da corrida.

    Usa a curva distância × tempo formada pelas parciais (linear dentro de cada uma).
    O mínimo de T(x + L) − T(x) acontece com x ou x + L num ponto de quebra, então basta
    testar esses candidatos.
    """
    ds, ts = [0.0], [0.0]
    for p in parciais:
        if p["distance_m"] <= 0 or p["duration_s"] <= 0:
            continue
        ds.append(ds[-1] + p["distance_m"])
        ts.append(ts[-1] + p["duration_s"])
    total = ds[-1]
    if total + 0.5 < distancia_m:  # meio metro de folga para arredondamentos
        return None
    L = min(distancia_m, total)

    def T(x: float) -> float:
        i = bisect.bisect_right(ds, x)
        if i >= len(ds):
            return ts[-1]
        i = max(i, 1)
        d0, d1 = ds[i - 1], ds[i]
        return ts[i - 1] + (x - d0) / (d1 - d0) * (ts[i] - ts[i - 1])

    candidatos = {x for x in ds if x + L <= total + 1e-6} | {x - L for x in ds if x - L >= -1e-6}
    melhor = min(T(min(x + L, total)) - T(max(x, 0.0)) for x in candidatos)
    return melhor * (distancia_m / L)


# ---------------------------------------------------------------- amostras do relógio (FC, altitude)

def media_no_intervalo(amostras: Sequence[tuple[float, float]], t0: float, t1: float) -> float | None:
    """Média ponderada pelo tempo entre t0 e t1. Cada amostra (t, valor) vale até a próxima."""
    soma = peso = 0.0
    for (ta, v), (tb, _) in zip(amostras, amostras[1:]):
        if v is None:
            continue
        a, b = max(ta, t0), min(tb, t1)
        if b > a:
            soma += v * (b - a)
            peso += b - a
    return soma / peso if peso else None


def valor_em(amostras: Sequence[tuple[float, float]], t: float) -> float | None:
    """Interpolação linear da série (t, valor) no instante t."""
    if not amostras:
        return None
    ts = [a[0] for a in amostras]
    i = bisect.bisect_left(ts, t)
    if i <= 0:
        return amostras[0][1]
    if i >= len(amostras):
        return amostras[-1][1]
    (ta, va), (tb, vb) = amostras[i - 1], amostras[i]
    return va if tb == ta else va + (vb - va) * (t - ta) / (tb - ta)


def subida(amostras: Sequence[tuple[float, float]], histerese_m: float = 3.0) -> float | None:
    """Ganho de elevação acumulado, ignorando oscilações menores que a histerese (ruído)."""
    if len(amostras) < 2:
        return None
    total, base = 0.0, amostras[0][1]
    for _, alt in amostras[1:]:
        if alt - base >= histerese_m:
            total += alt - base
            base = alt
        elif alt < base:
            base = alt
    return total


def completar_parciais(parciais: Sequence[dict], t0: float, fc: Sequence[tuple[float, float]],
                       alt: Sequence[tuple[float, float]]) -> list[dict]:
    """Acrescenta FC média e variação de altitude a cada parcial (que começa em t0)."""
    out, t = [], t0
    for p in parciais:
        fim = t + p["duration_s"]
        hr = media_no_intervalo(fc, t, fim) if fc else None
        a0, a1 = (valor_em(alt, t), valor_em(alt, fim)) if alt else (None, None)
        out.append(p | {"avg_hr": round(hr) if hr else None,
                        "elevation_change_m": round(a1 - a0, 1) if a0 is not None and a1 is not None else None})
        t = fim
    return out


def parciais_ou_inteira(run: dict, parciais: Sequence[dict]) -> list[dict]:
    """As parciais da corrida, ou a corrida inteira como um trecho só (treino manual)."""
    if parciais:
        return list(parciais)
    if run.get("distance_m") and run.get("duration_s"):
        return [{"distance_m": run["distance_m"], "duration_s": run["duration_s"]}]
    return []


# ---------------------------------------------------------------- previsão de prova

def riegel(tempo_s: float, de_m: float, para_m: float, expoente: float = 1.06) -> float:
    """Fórmula de Riegel: T2 = T1 · (D2 / D1)^1,06."""
    return tempo_s * (para_m / de_m) ** expoente


def prever(esforcos: dict[float, float], para_m: float, minimo_m: float = 5000) -> float | None:
    """Previsão para `para_m` a partir dos melhores esforços {distância: tempo}.

    Só usa esforços de pelo menos `minimo_m` (tiros curtos superestimam a resistência) e
    fica com a previsão mais rápida.
    """
    cands = [riegel(t, d, para_m) for d, t in esforcos.items() if t and d >= minimo_m]
    return min(cands) if cands else None


# ---------------------------------------------------------------- zonas de FC

# Limites superiores de Z1..Z4 em fração da FC máxima; Z5 vai até o fim.
FRACOES_ZONAS = (0.70, 0.78, 0.84, 0.90)
NOMES_ZONAS = (("Z1", "Recuperação"), ("Z2", "Aeróbico leve"), ("Z3", "Aeróbico"),
               ("Z4", "Limiar"), ("Z5", "Máximo"))


def limites_zonas(max_hr: int) -> list[dict]:
    """Faixas de bpm de cada zona. Com FC máx. 186: <130, 130–145, 146–156, 157–167, 168+."""
    t = [round(max_hr * f) for f in FRACOES_ZONAS]
    faixas = [(None, t[0] - 1), (t[0], t[1]), (t[1] + 1, t[2]), (t[2] + 1, t[3]), (t[3] + 1, None)]
    zonas = []
    for (nome, rotulo), (de, ate) in zip(NOMES_ZONAS, faixas):
        faixa = f"<{ate + 1}" if de is None else f"{de}+" if ate is None else f"{de}–{ate}"
        zonas.append({"nome": nome, "rotulo": rotulo, "de": de, "ate": ate, "faixa": faixa})
    return zonas


def zona_de(bpm: float, zonas: Sequence[dict]) -> int:
    for i, z in enumerate(zonas):
        if z["ate"] is None or bpm <= z["ate"]:
            return i
    return len(zonas) - 1


def tempo_em_zonas(amostras: Sequence[tuple[float, float]], zonas: Sequence[dict]) -> list[int]:
    """Segundos em cada zona a partir de amostras (t_s, bpm). Cada amostra vale até a próxima."""
    seg = [0.0] * len(zonas)
    for (t0, hr), (t1, _) in zip(amostras, amostras[1:]):
        if hr and t1 > t0:
            seg[zona_de(hr, zonas)] += t1 - t0
    return [round(s) for s in seg]


# ---------------------------------------------------------------- comparação

def treino_parecido(atual: dict, anteriores: Sequence[dict], tolerancia: float = 0.25) -> dict | None:
    """O treino anterior mais recente do mesmo tipo e com distância parecida (±25%).

    Sem nenhum com distância parecida, fica com o mais recente do mesmo tipo.
    `anteriores` deve vir do mais recente para o mais antigo.
    """
    mesmos = [r for r in anteriores
              if r["run_type"] == atual["run_type"] and r["started_at"] < atual["started_at"]
              and r["id"] != atual["id"] and r.get("avg_pace_s_per_km")]
    for r in mesmos:
        if atual["distance_m"] and abs(r["distance_m"] - atual["distance_m"]) <= tolerancia * atual["distance_m"]:
            return r
    return mesmos[0] if mesmos else None


def comparar(atual: dict, anterior: dict) -> dict:
    """Positivo = melhorou: ritmo_s é quanto ficou mais rápido; fc, quanto a FC média caiu."""
    fc = None
    if atual.get("avg_hr") and anterior.get("avg_hr"):
        fc = anterior["avg_hr"] - atual["avg_hr"]
    return {
        "run_id": anterior["id"],
        "started_at": anterior["started_at"],
        "ritmo_s": round(anterior["avg_pace_s_per_km"] - atual["avg_pace_s_per_km"]),
        "fc": fc,
    }
