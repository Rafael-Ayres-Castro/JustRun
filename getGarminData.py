import io
import os
import zipfile
from datetime import date, timedelta
from pathlib import Path

import fitdecode
import gpxpy.gpx
import requests

def carregar_api_key():
    """Lê GARMIN_API_KEY do ambiente ou do arquivo .env (ignorado pelo Git)."""
    chave = os.environ.get("GARMIN_API_KEY")
    arquivo = Path(__file__).parent / ".env"
    if not chave and arquivo.exists():
        for linha in arquivo.read_text(encoding="utf-8").splitlines():
            nome, _, conteudo = linha.partition("=")
            if nome.strip() == "GARMIN_API_KEY":
                chave = conteudo.strip().strip("\"'")
    if not chave:
        raise SystemExit("Defina GARMIN_API_KEY no arquivo .env (veja .env.example)")
    return chave


API_KEY = carregar_api_key()
BASE_URL = "https://personal.connectapi.garmin.com"

# 1. Trocar a API Key pelo Access Token
token_res = requests.post(
    f"{BASE_URL}/personalapitoken-service/personal-api/personal-api-key/token",
    headers={"Authorization": f"ApiKey {API_KEY}"}
)
token_res.raise_for_status()

# A resposta vem como texto puro (text/plain): o corpo é o próprio token
access_token = token_res.text.strip()

# 2. Consultar a lista de atividades usando o servidor e rota corretos
headers = {
    "Authorization": f"Bearer {access_token}",
    "Accept": "application/json"
}

# Filtro: apenas os últimos 7 dias (contando hoje)
hoje = date.today()
params = {
    "startDate": (hoje - timedelta(days=6)).isoformat(),
    "endDate": hoje.isoformat(),
    "limit": 100
}

atividades_res = requests.get(
    f"{BASE_URL}/activitylist-service/activities/search/activities",
    headers=headers,
    params=params
)
atividades_res.raise_for_status()
atividades = atividades_res.json()


def formatar_duracao(segundos):
    minutos, seg = divmod(round(segundos or 0), 60)
    horas, minutos = divmod(minutos, 60)
    return f"{horas:02d}:{minutos:02d}:{seg:02d}"


def formatar_ritmo(metros_por_segundo):
    if not metros_por_segundo:
        return "-"
    minutos, seg = divmod(round(1000 / metros_por_segundo), 60)
    return f"{minutos}:{seg:02d} min/km"


def valor(dado, unidade=""):
    return "-" if dado is None else f"{round(dado)}{unidade}"


print(f"{len(atividades)} atividade(s) de {params['startDate']} a {params['endDate']}")

for a in atividades:
    # "or {}" evita erro quando o campo vem ausente ou nulo
    tipo_evento = (a.get("eventType") or {}).get("typeKey", "-")
    tipo_atividade = (a.get("activityType") or {}).get("typeKey", "-") 

    print()
    print(f"{a.get('startTimeLocal')} - {a.get('activityName')}")
    print(f"  Tipo do evento:    {tipo_evento}")
    print(f"  Tipo de atividade: {tipo_atividade}")
    print(f"  Distância:         {(a.get('distance') or 0) / 1000:.2f} km")
    print(f"  Duração:           {formatar_duracao(a.get('duration'))}")
    if "running" in tipo_atividade:
        print(f"  Ritmo médio:       {formatar_ritmo(a.get('averageSpeed'))}")
    print(f"  FC média / máx:    {valor(a.get('averageHR'))} / {valor(a.get('maxHR'), ' bpm')}")
    print(f"  Ganho de elevação: {valor(a.get('elevationGain'), ' m')}")
    print(f"  Calorias:          {valor(a.get('calories'), ' kcal')}")
    print(f"  Carga de treino:   {valor(a.get('activityTrainingLoad'))}")

# Calorias do dia de hoje
resumo_res = requests.get(
    f"{BASE_URL}/usersummary-service/usersummary/daily",
    headers=headers,
    params={"calendarDate": date.today().isoformat()}
)
resumo_res.raise_for_status()
resumo = resumo_res.json()

print()
print(f"Calorias de {resumo.get('calendarDate')}")
print(f"  Total gasto:    {resumo.get('totalKilocalories')} kcal")
print(f"  Ativas:         {resumo.get('activeKilocalories')} kcal")
print(f"  Em repouso:     {resumo.get('bmrKilocalories')} kcal")
print(f"  Consumidas:     {resumo.get('consumedKilocalories')} kcal")
print(f"  Restantes:      {resumo.get('remainingKilocalories')} kcal")

# ---------------------------------------------------------------------------
# Trajeto: baixa o arquivo FIT de cada atividade e salva como GPX
# (GPX abre no Google My Maps, Strava, Komoot, gpx.studio etc.)
# ---------------------------------------------------------------------------
SEMICIRCULO = 180 / 2**31  # o FIT guarda lat/lon em "semicírculos"; isto converte para graus


def fit_para_gpx(dados_fit, nome):
    """Lê os pontos de GPS (mensagens 'record') do FIT e monta um GPX."""
    trilha = gpxpy.gpx.GPXTrack(name=nome)
    segmento = gpxpy.gpx.GPXTrackSegment()
    trilha.segments.append(segmento)

    with fitdecode.FitReader(io.BytesIO(dados_fit)) as fit:
        for frame in fit:
            if not (isinstance(frame, fitdecode.FitDataMessage) and frame.name == "record"):
                continue
            lat = frame.get_value("position_lat", fallback=None)
            lon = frame.get_value("position_long", fallback=None)
            if lat is None or lon is None:
                continue  # ponto sem GPS
            altitude = (frame.get_value("enhanced_altitude", fallback=None)
                        or frame.get_value("altitude", fallback=None))
            segmento.points.append(gpxpy.gpx.GPXTrackPoint(
                latitude=lat * SEMICIRCULO,
                longitude=lon * SEMICIRCULO,
                elevation=altitude,
                time=frame.get_value("timestamp", fallback=None),
            ))

    gpx = gpxpy.gpx.GPX()
    gpx.creator = "JustRun"
    gpx.tracks.append(trilha)
    return gpx, len(segmento.points)


pasta = Path(__file__).parent / "trajetos"
pasta.mkdir(exist_ok=True)
print()

for a in atividades:
    # O download devolve ZIP: o Accept precisa ser genérico (com application/json dá 406)
    arquivo_res = requests.get(
        f"{BASE_URL}/download-service/files/activity/{a['activityId']}",
        headers={"Authorization": f"Bearer {access_token}", "Accept": "*/*"}
    )
    arquivo_res.raise_for_status()

    with zipfile.ZipFile(io.BytesIO(arquivo_res.content)) as z:
        nome_fit = next((n for n in z.namelist() if n.lower().endswith(".fit")), None)
        dados_fit = z.read(nome_fit) if nome_fit else None

    nome = a.get("activityName") or "Atividade"
    gpx, total_pontos = fit_para_gpx(dados_fit, nome) if dados_fit else (None, 0)
    if not total_pontos:
        print(f"Sem trajeto GPS: {nome}")
        continue

    arquivo = pasta / f"{a['startTimeLocal'][:10]}_{a['activityId']}.gpx"
    arquivo.write_text(gpx.to_xml(), encoding="utf-8")
    print(f"Trajeto salvo ({total_pontos} pontos): {arquivo}")
