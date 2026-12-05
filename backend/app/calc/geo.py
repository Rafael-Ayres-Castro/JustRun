"""Percursos: distância entre pontos, polyline codificada e simplificação.

Pontos são (lat, lon). A polyline segue o formato do Google (precisão 5), o mesmo
que o frontend decodifica em js/polyline.js.
"""

import math
from collections.abc import Sequence

RAIO_TERRA_M = 6371000.0

Ponto = tuple[float, float]


def haversine(a: Sequence[float], b: Sequence[float]) -> float:
    """Distância em metros entre dois pontos (lat, lon)."""
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dp = p2 - p1
    dl = math.radians(b[1] - a[1])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * RAIO_TERRA_M * math.asin(min(1.0, math.sqrt(h)))


def comprimento(pts: Sequence[Sequence[float]]) -> float:
    return sum(haversine(pts[i - 1], pts[i]) for i in range(1, len(pts)))


# ---------------------------------------------------------------- polyline

def _codificar_valor(v: int) -> str:
    v = ~(v << 1) if v < 0 else v << 1
    out = []
    while v >= 0x20:
        out.append(chr((0x20 | (v & 0x1F)) + 63))
        v >>= 5
    out.append(chr(v + 63))
    return "".join(out)


def encode_polyline(pts: Sequence[Sequence[float]], precisao: int = 5) -> str:
    fator = 10 ** precisao
    out = []
    ant_lat = ant_lon = 0
    for p in pts:
        lat, lon = round(p[0] * fator), round(p[1] * fator)
        out.append(_codificar_valor(lat - ant_lat))
        out.append(_codificar_valor(lon - ant_lon))
        ant_lat, ant_lon = lat, lon
    return "".join(out)


def decode_polyline(s: str, precisao: int = 5) -> list[Ponto]:
    fator = 10 ** precisao
    pts: list[Ponto] = []
    i = lat = lon = 0

    def proximo() -> int:
        nonlocal i
        res = shift = 0
        while True:
            b = ord(s[i]) - 63
            i += 1
            res |= (b & 0x1F) << shift
            shift += 5
            if b < 0x20:
                break
        return ~(res >> 1) if res & 1 else res >> 1

    while i < len(s):
        lat += proximo()
        lon += proximo()
        pts.append((lat / fator, lon / fator))
    return pts


# ---------------------------------------------------------------- simplificação

def _dist_segmento(p: Ponto, a: Ponto, b: Ponto) -> float:
    """Distância (m) de p ao segmento ab, numa projeção plana local (ok para trechos curtos)."""
    k = math.cos(math.radians(a[0]))
    ax, ay = a[1] * k, a[0]
    bx, by = b[1] * k, b[0]
    px, py = p[1] * k, p[0]
    dx, dy = bx - ax, by - ay
    if dx == dy == 0:
        t = 0.0
    else:
        t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    qx, qy = ax + t * dx, ay + t * dy
    return math.hypot(px - qx, py - qy) * (math.pi / 180) * RAIO_TERRA_M


def simplificar(pts: Sequence[Ponto], tolerancia_m: float) -> list[Ponto]:
    """Douglas-Peucker iterativo: mantém o formato do percurso com bem menos pontos."""
    n = len(pts)
    if n <= 2:
        return list(pts)
    manter = [False] * n
    manter[0] = manter[-1] = True
    pilha = [(0, n - 1)]
    while pilha:
        ini, fim = pilha.pop()
        maior, idx = 0.0, -1
        for i in range(ini + 1, fim):
            d = _dist_segmento(pts[i], pts[ini], pts[fim])
            if d > maior:
                maior, idx = d, i
        if idx >= 0 and maior > tolerancia_m:
            manter[idx] = True
            pilha.append((ini, idx))
            pilha.append((idx, fim))
    return [p for p, m in zip(pts, manter) if m]


# ---------------------------------------------------------------- privacidade

ZONA_PRIVADA_M = 200.0


def _ate(pts: Sequence[Ponto], metros: float) -> tuple[int, Ponto]:
    """Índice do primeiro ponto depois de `metros` e o ponto exato onde essa distância cai."""
    acc = 0.0
    for i in range(1, len(pts)):
        d = haversine(pts[i - 1], pts[i])
        if acc + d >= metros:
            t = (metros - acc) / d if d else 0.0
            a, b = pts[i - 1], pts[i]
            return i, (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
        acc += d
    return len(pts), pts[-1]


def aparar_pontas(pts: Sequence[Ponto], metros: float = ZONA_PRIVADA_M) -> list[Ponto] | None:
    """Tira os primeiros e os últimos `metros` do percurso: quem vê a corrida de outra pessoa
    não descobre onde ela mora. Percurso curto demais para sobrar algo útil: None."""
    pts = list(pts)
    if len(pts) < 2 or comprimento(pts) <= 2 * metros + 200:
        return None
    i, inicio = _ate(pts, metros)
    j, fim = _ate(pts[::-1], metros)
    meio = pts[i:len(pts) - j]
    return [inicio, *meio, fim]
