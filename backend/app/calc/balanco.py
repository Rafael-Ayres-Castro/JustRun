"""Balanço das últimas 4 semanas: o que evoluiu e o que melhorar.

Regras simples e explicáveis, comparando as últimas 4 semanas (28 dias até hoje) com as 4
anteriores. Cada item tem um `icone` (volume, ritmo, longao, plano, constancia, recorde,
alerta), um título curto e um texto com os números que o justificam.
"""

from collections.abc import Sequence
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from app.calc.agregados import dia_local, inicio_semana
from app.calc.metricas import ritmo

FACEIS = ("leve", "regenerativo", "longao")
QUALIDADE = ("tempo", "intervalado", "prova")
NOMES_TIPO = {"regenerativo": "regenerativos", "leve": "leves", "longao": "longões",
              "tempo": "treinos de ritmo", "intervalado": "intervalados", "prova": "provas"}
MAXIMO = 3


def _km(rs: Sequence[dict]) -> float:
    return sum(r["distance_m"] for r in rs) / 1000


def _ritmo(rs: Sequence[dict]) -> float | None:
    return ritmo(sum(r["distance_m"] for r in rs), sum(r["duration_s"] for r in rs))


def _fc(rs: Sequence[dict]) -> float | None:
    com = [r for r in rs if r.get("avg_hr")]
    if not com:
        return None
    return sum(r["avg_hr"] * r["duration_s"] for r in com) / sum(r["duration_s"] for r in com)


def _lista(xs: Sequence[str]) -> str:
    return xs[0] if len(xs) == 1 else f"{', '.join(xs[:-1])} e {xs[-1]}"


def _fmt_km(v: float) -> str:
    return f"{v:.0f}" if v >= 20 else f"{v:.1f}".replace(".", ",")


def _fmt_ritmo(s: float) -> str:
    t = round(s)
    return f"{t // 60}'{t % 60:02d}\""


def balanco(runs: Sequence[dict], tz: ZoneInfo, agora: datetime, *, meta_semanal_km: float | None = None,
            planejados: Sequence[dict] = (), recordes_recentes: Sequence[str] = ()) -> dict:
    """`planejados`: os das últimas 4 semanas que já passaram, cada um com `feito` (bool).
    `recordes_recentes`: rótulos dos recordes pessoais batidos nos últimos 28 dias."""
    hoje = agora.astimezone(tz).date()
    ini_a = hoje - timedelta(days=27)
    ini_b = ini_a - timedelta(days=28)

    def entre(ini: date, fim: date) -> list[dict]:
        return [r for r in runs if ini <= dia_local(r["started_at"], tz) <= fim]

    a = entre(ini_a, hoje)
    b = entre(ini_b, ini_a - timedelta(days=1))
    evoluiu: list[dict] = []
    melhorar: list[dict] = []

    def ok(icone, titulo, texto):
        evoluiu.append({"icone": icone, "titulo": titulo, "texto": texto})

    def atencao(icone, titulo, texto):
        melhorar.append({"icone": icone, "titulo": titulo, "texto": texto})

    if not a:
        atencao("alerta", "Nenhuma corrida em 4 semanas",
                "Recomece com 2 ou 3 treinos leves por semana antes de voltar ao volume de antes.")
        return {"evoluiu": evoluiu, "melhorar": melhorar, "janela": "últimas 4 semanas"}

    # recordes pessoais
    if recordes_recentes:
        ok("recorde", "Recorde pessoal" if len(recordes_recentes) == 1 else "Recordes pessoais",
           f"Melhor tempo de sempre em {_lista(recordes_recentes)}.")

    # volume
    km_a, km_b = _km(a), _km(b)
    if km_b >= 5:
        var = km_a / km_b - 1
        if var >= 0.08:
            ok("volume", f"Volume subiu {var:.0%}",
               f"{_fmt_km(km_a)} km nas últimas 4 semanas, contra {_fmt_km(km_b)} km nas 4 anteriores.")
        elif var <= -0.2:
            atencao("volume", f"Volume caiu {-var:.0%}",
                    f"{_fmt_km(km_a)} km nas últimas 4 semanas, contra {_fmt_km(km_b)} km nas 4 anteriores.")

    # pico de volume: últimos 7 dias bem acima da média das 3 semanas antes
    ult7 = _km(entre(hoje - timedelta(days=6), hoje))
    antes3 = _km(entre(hoje - timedelta(days=27), hoje - timedelta(days=7))) / 3
    if antes3 >= 5 and ult7 > antes3 * 1.3 and ult7 - antes3 >= 5:
        atencao("alerta", "Volume subiu rápido",
                f"{_fmt_km(ult7)} km nos últimos 7 dias, contra uma média de {_fmt_km(antes3)} km. "
                "Aumentar mais de 10% por semana eleva o risco de lesão.")

    # ritmo dos treinos fáceis, com a FC quando houver
    fa = [r for r in a if r["run_type"] in FACEIS]
    fb = [r for r in b if r["run_type"] in FACEIS]
    pa, pb = _ritmo(fa), _ritmo(fb)
    if pa and pb and pb - pa >= 3:
        fca, fcb = _fc(fa), _fc(fb)
        fc = f", com a FC média parecida ({fca:.0f} bpm)" if fca and fcb and fca <= fcb + 2 else ""
        ok("ritmo", f"Treinos fáceis {round(pb - pa)} s/km mais rápidos",
           f"{_fmt_ritmo(pa)}/km nas últimas 4 semanas, contra {_fmt_ritmo(pb)}/km antes{fc}.")

    # ritmo dos treinos de qualidade (tempo)
    ta = _ritmo([r for r in a if r["run_type"] == "tempo"])
    tb = _ritmo([r for r in b if r["run_type"] == "tempo"])
    if ta and tb and tb - ta >= 3:
        ok("ritmo", f"Treinos de ritmo {round(tb - ta)} s/km mais rápidos",
           f"{_fmt_ritmo(ta)}/km nas últimas 4 semanas, contra {_fmt_ritmo(tb)}/km antes.")

    # leves rápidos demais: perto do ritmo de tempo
    leves = _ritmo([r for r in a if r["run_type"] in ("leve", "regenerativo")])
    if leves and ta and leves - ta < 25:
        atencao("ritmo", "Leves rápidos demais",
                f"Seus leves ({_fmt_ritmo(leves)}/km) estão só {round(leves - ta)} s/km mais lentos que os "
                f"treinos de ritmo. Correr os leves 45 a 75 s/km mais devagar ajuda a recuperar.")

    # longão
    maior_a = max((r["distance_m"] for r in a), default=0) / 1000
    maior_b = max((r["distance_m"] for r in b), default=0) / 1000
    if maior_b and maior_a - maior_b >= 1:
        ok("longao", f"Longão mais longo: {_fmt_km(maior_a)} km",
           f"Nas 4 semanas anteriores, a corrida mais longa foi de {_fmt_km(maior_b)} km.")
    ultimo_longao = max((dia_local(r["started_at"], tz) for r in runs if r["run_type"] == "longao"
                         and r["started_at"] <= agora), default=None)
    if ultimo_longao and (hoje - ultimo_longao).days >= 21 and len(a) >= 4:
        atencao("longao", f"{(hoje - ultimo_longao).days // 7} semanas sem longão",
                "O longão semanal é o que mais constrói resistência para provas de 10 km para cima.")

    # variedade: treinos de qualidade
    if len(a) >= 6 and not any(r["run_type"] in QUALIDADE for r in a):
        atencao("ritmo", "Sem treino de ritmo há 4 semanas",
                "Um tempo run ou intervalado por semana é o que mais melhora o ritmo de prova.")

    # constância: semanas completas com 3 treinos ou mais
    seg = inicio_semana(hoje)
    por_semana = [sum(1 for r in runs if seg - timedelta(weeks=k) <= dia_local(r["started_at"], tz)
                      < seg - timedelta(weeks=k - 1)) for k in range(1, 5)]
    if all(n >= 3 for n in por_semana):
        ok("constancia", "Constância",
           "3 treinos ou mais em cada uma das últimas 4 semanas completas.")
    elif sum(1 for n in por_semana if n == 0) >= 2:
        atencao("constancia", "Semanas sem correr",
                f"{sum(1 for n in por_semana if n == 0)} das últimas 4 semanas ficaram sem treino.")

    # plano
    if len(planejados) >= 3:
        feitos = sum(1 for p in planejados if p["feito"])
        adesao = feitos / len(planejados)
        if adesao >= 0.8:
            ok("plano", "Plano em dia", f"Você fez {feitos} de {len(planejados)} treinos planejados nas últimas 4 semanas.")
        elif adesao < 0.6:
            perdidos: dict[str, int] = {}
            for p in planejados:
                if not p["feito"]:
                    perdidos[p["run_type"]] = perdidos.get(p["run_type"], 0) + 1
            tipo = max(perdidos, key=perdidos.get)
            atencao("plano", f"{feitos} de {len(planejados)} treinos do plano",
                    f"Os que mais ficaram para trás foram os {NOMES_TIPO[tipo]}. "
                    "Um plano um pouco menor e cumprido rende mais que um grande pela metade.")

    # meta semanal
    if meta_semanal_km:
        media = sum(r["distance_m"] for r in runs if seg - timedelta(weeks=4) <= dia_local(r["started_at"], tz) < seg) / 4000
        if media >= meta_semanal_km:
            ok("volume", "Meta semanal batida", f"Média de {_fmt_km(media)} km por semana; a meta é {_fmt_km(meta_semanal_km)} km.")
        elif media < meta_semanal_km * 0.85:
            atencao("volume", "Abaixo da meta semanal",
                    f"Média de {_fmt_km(media)} km por semana nas últimas 4 semanas; a meta é {_fmt_km(meta_semanal_km)} km.")

    return {"evoluiu": evoluiu[:MAXIMO], "melhorar": melhorar[:MAXIMO], "janela": "últimas 4 semanas"}
