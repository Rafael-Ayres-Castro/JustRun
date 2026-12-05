"""Gera arquivos FIT pequenos para os testes (o fitdecode só lê, não escreve).

Formato: cabeçalho de 14 bytes, mensagens de definição + dados (little endian) e CRC no fim.
"""

import struct
from datetime import datetime, timezone

EPOCA_FIT = datetime(1989, 12, 31, tzinfo=timezone.utc)
GRAU_EM_SEMICIRCULOS = 2**31 / 180

_CRC = [0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401,
        0xA001, 0x6C00, 0x7800, 0xB401, 0x5000, 0x9C01, 0x8801, 0x4400]


def crc(dados: bytes) -> int:
    c = 0
    for b in dados:
        for nibble in (b & 0xF, b >> 4):
            t = _CRC[c & 0xF]
            c = (c >> 4) & 0x0FFF
            c = c ^ t ^ _CRC[nibble]
    return c


# (número do campo, formato struct, tipo base do FIT)
U8, U16, U32, S32, ENUM = ("B", 0x02), ("H", 0x84), ("I", 0x86), ("i", 0x85), ("B", 0x00)

MENSAGENS = {
    # nome: (número global, [(campo, número, tipo)])
    "file_id": (0, [("type", 0, ENUM), ("manufacturer", 1, U16), ("product", 2, U16)]),
    "event": (21, [("timestamp", 253, U32), ("event", 0, ENUM), ("event_type", 1, ENUM)]),
    "record": (20, [("timestamp", 253, U32), ("lat", 0, S32), ("lon", 1, S32), ("distance", 5, U32),
                    ("heart_rate", 3, U8), ("altitude", 78, U32)]),
    "session": (18, [("timestamp", 253, U32), ("start_time", 2, U32), ("sport", 5, ENUM),
                     ("total_elapsed_time", 7, U32), ("total_timer_time", 8, U32), ("total_distance", 9, U32),
                     ("avg_heart_rate", 16, U8), ("max_heart_rate", 17, U8)]),
}


def ts(d: datetime) -> int:
    return int((d - EPOCA_FIT).total_seconds())


def gerar(mensagens: list[tuple[str, dict]]) -> bytes:
    """mensagens: [(nome, {campo: valor já na escala do FIT})]."""
    corpo = bytearray()
    locais: dict[str, int] = {}
    for nome, valores in mensagens:
        glob, campos = MENSAGENS[nome]
        if nome not in locais:
            locais[nome] = len(locais)
            corpo += bytes([0x40 | locais[nome], 0, 0]) + struct.pack("<HB", glob, len(campos))
            for _, num, (fmt, base) in campos:
                corpo += bytes([num, struct.calcsize(fmt), base])
        corpo += bytes([locais[nome]])
        for campo, _, (fmt, _) in campos:
            corpo += struct.pack("<" + fmt, valores[campo])
    cab = struct.pack("<BBHI4s", 14, 0x20, 2132, len(corpo), b".FIT")
    cab += struct.pack("<H", crc(cab))
    arquivo = cab + bytes(corpo)
    return arquivo + struct.pack("<H", crc(arquivo))


def corrida(inicio: datetime, segundos: int, pausa_em: int | None = None, pausa_s: int = 0,
            ms: float = 3.0, fc: int = 150) -> bytes:
    """Corrida em linha reta para o leste a `ms` m/s, um registro por segundo, com uma pausa opcional."""
    msgs = [("file_id", {"type": 4, "manufacturer": 1, "product": 0}),
            ("event", {"timestamp": ts(inicio), "event": 0, "event_type": 0})]
    t_rel, dist = 0, 0.0
    lon_por_m = 1 / 111_195.0
    for s in range(segundos + 1):
        if pausa_em is not None and s == pausa_em:
            msgs.append(("event", {"timestamp": ts(inicio) + t_rel, "event": 0, "event_type": 4}))
            t_rel += pausa_s
            msgs.append(("event", {"timestamp": ts(inicio) + t_rel, "event": 0, "event_type": 0}))
        msgs.append(("record", {
            "timestamp": ts(inicio) + t_rel, "lat": round(-22.97 * GRAU_EM_SEMICIRCULOS),
            "lon": round((-43.2 + dist * lon_por_m) * GRAU_EM_SEMICIRCULOS), "distance": round(dist * 100),
            "heart_rate": fc, "altitude": round((10 + 500) * 5)}))
        t_rel += 1
        dist += ms
    total = dist - ms
    msgs.append(("event", {"timestamp": ts(inicio) + t_rel - 1, "event": 0, "event_type": 4}))
    msgs.append(("session", {
        "timestamp": ts(inicio) + t_rel - 1, "start_time": ts(inicio), "sport": 1,
        "total_elapsed_time": (t_rel - 1) * 1000, "total_timer_time": segundos * 1000,
        "total_distance": round(total * 100), "avg_heart_rate": fc, "max_heart_rate": fc + 10}))
    return gerar(msgs)
