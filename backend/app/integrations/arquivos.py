"""Leitura de arquivos de atividade: FIT (fitdecode), GPX (gpxpy), TCX (XML) e ZIP com eles.

Tudo vira `Atividade`. Os tempos de cada ponto são de movimento: as pausas do relógio
(eventos de timer no FIT) ou, no GPX e no TCX, os intervalos sem pontos por mais de
PAUSA_S segundos não contam.
"""

import io
import re
import xml.etree.ElementTree as ET
import zipfile
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import PurePosixPath

import fitdecode
import gpxpy

from app.calc import metricas as m
from app.integrations.atividade import Atividade

SEMICIRCULO = 180 / 2**31  # o FIT guarda lat/lon em semicírculos
PAUSA_S = 30.0  # sem pontos por mais que isto (GPX/TCX) = relógio pausado
MAX_NO_ZIP = 50
MAX_DESCOMPACTADO = 50 * 1024 * 1024

# O id da atividade no nome do arquivo exportado pelo Garmin Connect: 12345678901_ACTIVITY.fit
_ID_NO_NOME = re.compile(r"(?<!\d)(\d{9,12})(?!\d)")

# Nomes automáticos do Garmin ("Rio de Janeiro Corrida", "Treadmill Running"): sem valor como
# título no app, que então mostra o tipo do treino
_NOMES_PADRAO = ("corrida", "running", "run", "corrida em esteira", "treadmill running", "corrida em trilha",
                 "trail running", "corrida de trilha", "corrida na pista", "track running")
# Só estes podem vir depois do nome da cidade ("Tempo run" é um título de verdade)
_SUFIXOS_PADRAO = ("corrida", "running", "corrida em esteira", "trail running", "corrida em trilha")


class ArquivoInvalido(ValueError):
    pass


@dataclass
class Lido:
    nome: str
    atividade: Atividade | None = None
    erro: str | None = None


def id_do_nome(nome: str) -> int | None:
    achado = _ID_NO_NOME.search(PurePosixPath(nome).name)
    return int(achado.group(1)) if achado else None


def titulo_util(titulo: str | None, local: str | None = None) -> str | None:
    """O título dado pela pessoa, ou None se for o nome automático do relógio."""
    t = (titulo or "").strip()
    if not t:
        return None
    baixo = t.lower()
    if local and baixo.startswith(local.lower()):
        baixo = baixo[len(local):].strip(" -–·")
    if baixo in _NOMES_PADRAO:
        return None
    if not local and any(baixo.endswith(" " + s) for s in _SUFIXOS_PADRAO) and len(baixo.split()) <= 5:
        return None
    return t[:120]


def nome_aparelho(produto: str | None) -> str | None:
    """"fr965_music" → "Forerunner 965 Music"."""
    if not produto or not isinstance(produto, str):
        return None
    marcas = {"fr": "Forerunner", "fenix": "fēnix", "epix": "epix", "venu": "Venu", "vivoactive": "vívoactive",
              "instinct": "Instinct", "enduro": "Enduro", "edge": "Edge", "approach": "Approach", "descent": "Descent"}
    partes = produto.lower().split("_")
    achado = re.fullmatch(r"([a-z]+)(\d*[a-z]?)", partes[0])
    if not achado or achado.group(1) not in marcas:
        return None
    nome = [marcas[achado.group(1)]] + ([achado.group(2).upper() if achado.group(2)[-1:].isalpha() else achado.group(2)]
                                         if achado.group(2) else [])
    nome += [p.capitalize() for p in partes[1:] if p]
    return " ".join(nome)


# ---------------------------------------------------------------- pontos → trechos, série e amostras

def _montar(atv: Atividade, pts: list[dict], tempos_mov: list[float] | None = None,
            quebras: list[int] | None = None) -> None:
    """Preenche trechos, série e amostras a partir dos pontos em ordem de tempo.

    pts: dicts com t (datetime), e opcionais lat, lon, dist, hr, alt.
    tempos_mov/quebras: já calculados (FIT); sem eles, usa a regra das lacunas de PAUSA_S.
    """
    if tempos_mov is None:
        tempos_mov, quebras, base, trecho = [], [], 0.0, 0
        for i, p in enumerate(pts):
            if i:
                dt = (p["t"] - pts[i - 1]["t"]).total_seconds()
                if dt > PAUSA_S:
                    trecho += 1
                else:
                    base += max(dt, 0.0)
            tempos_mov.append(base)
            quebras.append(trecho)

    trechos: dict[int, list] = {}
    for p, t, q in zip(pts, tempos_mov, quebras):
        if p.get("lat") is not None and p.get("lon") is not None:
            trechos.setdefault(q, []).append((p["lat"], p["lon"], t))
        if p.get("dist") is not None and (not atv.serie or (t > atv.serie[-1][1] and p["dist"] >= atv.serie[-1][0])):
            atv.serie.append((float(p["dist"]), t))
        if p.get("hr"):
            atv.amostras_fc.append((t, float(p["hr"])))
        if p.get("alt") is not None:
            atv.amostras_alt.append((t, float(p["alt"])))
    atv.trechos = [trechos[k] for k in sorted(trechos)]
    if len(atv.serie) < 2:  # sem distância do relógio: mede pelo GPS
        atv.serie = m.serie_de_trechos(atv.trechos)


def _completar_totais(atv: Atividade) -> None:
    """Totais que o arquivo não trouxe saem dos pontos."""
    if not atv.distance_m and atv.serie:
        atv.distance_m = atv.serie[-1][0]
    if not atv.duration_s and atv.serie:
        atv.duration_s = atv.serie[-1][1]
    if atv.amostras_fc:
        if atv.avg_hr is None:
            media = m.media_no_intervalo(atv.amostras_fc, 0, float("inf"))
            atv.avg_hr = round(media) if media else None
        if atv.max_hr is None:
            atv.max_hr = round(max(v for _, v in atv.amostras_fc))
    if atv.elevation_gain_m is None and atv.amostras_alt:
        atv.elevation_gain_m = m.subida(atv.amostras_alt)


# ---------------------------------------------------------------- FIT

def _tempos_do_timer(eventos: list[tuple[datetime, str]], registros: list[datetime]) -> tuple[list[float], list[int]]:
    """Tempo de movimento de cada registro e o trecho (entre pausas) a que ele pertence."""
    intervalos, aberto = [], None
    for ts, tipo in sorted(eventos):
        if tipo == "start" and aberto is None:
            aberto = ts
        elif tipo.startswith("stop") and aberto is not None:
            intervalos.append((aberto, ts))
            aberto = None
    if aberto is not None:
        intervalos.append((aberto, None))
    if not intervalos and registros:
        intervalos = [(registros[0], None)]

    tempos, quebras = [], []
    for ts in registros:
        soma, trecho = 0.0, 0
        for i, (a, b) in enumerate(intervalos):
            if ts < a:
                break
            trecho = i
            soma += ((min(ts, b) if b else ts) - a).total_seconds()
        tempos.append(soma)
        quebras.append(trecho)
    return tempos, quebras


def ler_fit(dados: bytes, nome: str = "") -> Atividade:
    registros, eventos, sessoes, produto, tipo_arquivo = [], [], [], None, None
    try:
        with fitdecode.FitReader(io.BytesIO(dados)) as fit:
            for fr in fit:
                if not isinstance(fr, fitdecode.FitDataMessage):
                    continue
                v = lambda campo: fr.get_value(campo, fallback=None)  # noqa: E731
                if fr.name == "record" and v("timestamp"):
                    lat, lon = v("position_lat"), v("position_long")
                    registros.append({
                        "t": v("timestamp"),
                        "lat": lat * SEMICIRCULO if lat is not None and lon is not None else None,
                        "lon": lon * SEMICIRCULO if lat is not None and lon is not None else None,
                        "dist": v("distance"), "hr": v("heart_rate"),
                        "alt": v("enhanced_altitude") if v("enhanced_altitude") is not None else v("altitude"),
                    })
                elif fr.name == "event" and v("event") == "timer" and v("timestamp"):
                    eventos.append((v("timestamp"), str(v("event_type") or "")))
                elif fr.name == "session":
                    sessoes.append({c: v(c) for c in (
                        "start_time", "total_timer_time", "total_elapsed_time", "total_distance", "avg_heart_rate",
                        "max_heart_rate", "avg_running_cadence", "avg_cadence", "avg_fractional_cadence",
                        "total_ascent", "total_calories", "sport", "sub_sport")})
                elif fr.name == "file_id":
                    tipo_arquivo = v("type")
                    produto = v("garmin_product") or produto
                elif fr.name == "device_info" and v("device_index") in ("creator", 0) and not produto:
                    produto = v("garmin_product")
    except (fitdecode.FitError, ValueError, KeyError, TypeError, EOFError) as e:
        raise ArquivoInvalido("O arquivo FIT está corrompido ou incompleto.") from e

    if tipo_arquivo not in (None, "activity"):
        raise ArquivoInvalido("Este FIT não é de uma atividade.")
    if not sessoes and not registros:
        raise ArquivoInvalido("O FIT não tem dados de atividade.")

    # Multiesporte: fica com a sessão de corrida mais longa
    corridas = [s for s in sessoes if "run" in str(s["sport"] or "")]
    s = max(corridas or sessoes, key=lambda x: x["total_distance"] or 0) if sessoes else {}
    registros.sort(key=lambda r: r["t"])
    if s.get("start_time") and len(sessoes) > 1:
        fim = s["start_time"] + _td(s.get("total_elapsed_time"))
        registros = [r for r in registros if s["start_time"] <= r["t"] <= fim]

    inicio = s.get("start_time") or (registros[0]["t"] if registros else None)
    if inicio is None:
        raise ArquivoInvalido("O FIT não informa quando a atividade começou.")
    cadencia = s.get("avg_running_cadence") or s.get("avg_cadence")
    if cadencia:  # o FIT guarda passadas por minuto (um pé); o app mostra passos
        cadencia = round((cadencia + (s.get("avg_fractional_cadence") or 0)) * 2)

    atv = Atividade(
        started_at=_utc(inicio), distance_m=float(s.get("total_distance") or 0),
        duration_s=float(s.get("total_timer_time") or 0), elapsed_s=s.get("total_elapsed_time"),
        garmin_activity_id=id_do_nome(nome), esporte=str(s.get("sport") or "running"),
        avg_hr=s.get("avg_heart_rate"), max_hr=s.get("max_heart_rate"), avg_cadence=cadencia,
        elevation_gain_m=float(s["total_ascent"]) if s.get("total_ascent") is not None else None,
        calories=s.get("total_calories"), aparelho=nome_aparelho(produto), origem="fit",
    )
    if s.get("sub_sport") == "treadmill":
        atv.esporte = "treadmill_running"
    tempos, quebras = _tempos_do_timer(eventos, [r["t"] for r in registros])
    _montar(atv, registros, tempos, quebras)
    _completar_totais(atv)
    return atv


def _td(segundos) -> timedelta:
    return timedelta(seconds=float(segundos or 0))


def _utc(d: datetime) -> datetime:
    return d.replace(tzinfo=timezone.utc) if d.tzinfo is None else d.astimezone(timezone.utc)


# ---------------------------------------------------------------- GPX

def _extensao(ponto, sufixo: str) -> float | None:
    for ext in ponto.extensions or []:
        for el in ext.iter():
            if el.tag == sufixo or el.tag.endswith("}" + sufixo):
                try:
                    return float(el.text)
                except (TypeError, ValueError):
                    return None
    return None


def ler_gpx(dados: bytes, nome: str = "") -> Atividade:
    try:
        gpx = gpxpy.parse(dados.decode("utf-8-sig", errors="replace"))
    except Exception as e:  # gpxpy levanta tipos variados para XML ruim
        raise ArquivoInvalido("O GPX não pôde ser lido.") from e
    trilha = next((t for t in gpx.tracks if any(s.points for s in t.segments)), None)
    if trilha is None:
        raise ArquivoInvalido("O GPX não tem trilha com pontos.")
    pts = []
    for seg_i, seg in enumerate(trilha.segments):
        for p in seg.points:
            if p.time is None:
                raise ArquivoInvalido("O GPX não tem os horários dos pontos (é uma rota, não uma atividade).")
            pts.append({"t": _utc(p.time), "lat": p.latitude, "lon": p.longitude, "alt": p.elevation,
                        "hr": _extensao(p, "hr"), "seg": seg_i})
    pts.sort(key=lambda p: p["t"])

    # Segmentos diferentes também são pausas
    tempos, quebras, base, trecho = [], [], 0.0, 0
    for i, p in enumerate(pts):
        if i:
            dt = (p["t"] - pts[i - 1]["t"]).total_seconds()
            if dt > PAUSA_S or p["seg"] != pts[i - 1]["seg"]:
                trecho += 1
            else:
                base += max(dt, 0.0)
        tempos.append(base)
        quebras.append(trecho)

    tipo = (trilha.type or "").strip().lower() or None
    atv = Atividade(started_at=pts[0]["t"], distance_m=0.0, duration_s=0.0,
                    garmin_activity_id=id_do_nome(nome), title=titulo_util(trilha.name),
                    esporte=tipo if tipo and not tipo.isdigit() else None, origem="gpx",
                    elapsed_s=(pts[-1]["t"] - pts[0]["t"]).total_seconds())
    _montar(atv, pts, tempos, quebras)
    _completar_totais(atv)
    return atv


# ---------------------------------------------------------------- TCX

def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _filho(el, *caminho):
    for nome in caminho:
        if el is None:
            return None
        el = next((c for c in el if _local(c.tag) == nome), None)
    return el


def _num(el, *caminho) -> float | None:
    alvo = _filho(el, *caminho)
    try:
        return float(alvo.text) if alvo is not None and alvo.text else None
    except ValueError:
        return None


def _data(txt: str | None) -> datetime | None:
    if not txt:
        return None
    try:
        return _utc(datetime.fromisoformat(txt.strip().replace("Z", "+00:00")))
    except ValueError:
        return None


def ler_tcx(dados: bytes, nome: str = "") -> Atividade:
    try:
        raiz = ET.fromstring(dados)
    except ET.ParseError as e:
        raise ArquivoInvalido("O TCX não pôde ser lido.") from e
    atividade = next((el for el in raiz.iter() if _local(el.tag) == "Activity"), None)
    if atividade is None:
        raise ArquivoInvalido("O TCX não tem atividade.")
    voltas = [c for c in atividade if _local(c.tag) == "Lap"]
    pts = []
    for volta in voltas:
        for el in volta.iter():
            if _local(el.tag) != "Trackpoint":
                continue
            t = _data(getattr(_filho(el, "Time"), "text", None))
            if t is None:
                continue
            pts.append({"t": t, "lat": _num(el, "Position", "LatitudeDegrees"),
                        "lon": _num(el, "Position", "LongitudeDegrees"), "alt": _num(el, "AltitudeMeters"),
                        "dist": _num(el, "DistanceMeters"), "hr": _num(el, "HeartRateBpm", "Value")})
    if not voltas and not pts:
        raise ArquivoInvalido("O TCX não tem voltas nem pontos.")
    pts.sort(key=lambda p: p["t"])

    soma = lambda campo: sum(_num(v, campo) or 0 for v in voltas)  # noqa: E731
    inicio = _data(voltas[0].get("StartTime")) if voltas else None
    inicio = inicio or _data(getattr(_filho(atividade, "Id"), "text", None)) or (pts[0]["t"] if pts else None)
    if inicio is None:
        raise ArquivoInvalido("O TCX não informa quando a atividade começou.")
    fcs_max = [x for v in voltas if (x := _num(v, "MaximumHeartRateBpm", "Value"))]
    atv = Atividade(started_at=inicio, distance_m=soma("DistanceMeters"), duration_s=soma("TotalTimeSeconds"),
                    garmin_activity_id=id_do_nome(nome), esporte=(atividade.get("Sport") or "").lower() or None,
                    max_hr=round(max(fcs_max)) if fcs_max else None, calories=round(soma("Calories")) or None,
                    title=titulo_util(getattr(_filho(atividade, "Notes"), "text", None)), origem="tcx",
                    elapsed_s=(pts[-1]["t"] - pts[0]["t"]).total_seconds() if pts else None)
    _montar(atv, pts)
    _completar_totais(atv)
    return atv


# ---------------------------------------------------------------- qualquer arquivo

def _formato(nome: str, dados: bytes) -> str | None:
    ext = PurePosixPath(nome.lower()).suffix.lstrip(".")
    if ext in ("fit", "gpx", "tcx", "zip"):
        return ext
    if dados[:4] == b"PK\x03\x04":
        return "zip"
    if len(dados) >= 12 and dados[8:12] == b".FIT":
        return "fit"
    inicio = dados[:2048].lower()
    if b"<gpx" in inicio:
        return "gpx"
    if b"trainingcenterdatabase" in inicio:
        return "tcx"
    return None


LEITORES = {"fit": ler_fit, "gpx": ler_gpx, "tcx": ler_tcx}


def ler_arquivo(nome: str, dados: bytes) -> list[Lido]:
    """Um arquivo pode trazer várias atividades (ZIP). Erros ficam no item, não derrubam os outros."""
    formato = _formato(nome, dados)
    if formato is None:
        return [Lido(nome, erro="Formato não reconhecido. Use FIT, GPX, TCX ou ZIP.")]
    if formato != "zip":
        try:
            return [Lido(nome, LEITORES[formato](dados, nome))]
        except ArquivoInvalido as e:
            return [Lido(nome, erro=str(e))]

    try:
        zf = zipfile.ZipFile(io.BytesIO(dados))
    except zipfile.BadZipFile:
        return [Lido(nome, erro="O ZIP está corrompido.")]
    lidos = []
    with zf:
        internos = [i for i in zf.infolist() if not i.is_dir() and _formato(i.filename, b"") in LEITORES]
        if not internos:
            return [Lido(nome, erro="O ZIP não tem arquivos FIT, GPX ou TCX.")]
        for info in internos[:MAX_NO_ZIP]:
            if info.file_size > MAX_DESCOMPACTADO:
                lidos.append(Lido(info.filename, erro="Arquivo grande demais."))
                continue
            for lido in ler_arquivo(info.filename, zf.read(info)):
                # Com uma atividade só, o id pode estar no nome do ZIP (12345678901.zip)
                if lido.atividade and lido.atividade.garmin_activity_id is None and len(internos) == 1:
                    lido.atividade.garmin_activity_id = id_do_nome(nome)
                lidos.append(lido)
    return lidos
