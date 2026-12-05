"""Conquistas, sequência de semanas e desafio do mês, calculados a partir das corridas.

Nada disso é gravado: sai das corridas a cada pedido, então apagar ou importar um treino
já muda o resultado. As corridas são dicts com `started_at` (com fuso), `distance_m` e
`duration_s`. Semanas começam na segunda-feira, no fuso do usuário.
"""

import math
from collections.abc import Sequence
from datetime import date, timedelta
from zoneinfo import ZoneInfo

from app.calc.agregados import dia_local, inicio_semana, soma_meses
from app.calc.metricas import MARATONA_M, MEIA_M

MESES = ("janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro",
         "outubro", "novembro", "dezembro")


# ---------------------------------------------------------------- sequência

def sequencia(runs: Sequence[dict], tz: ZoneInfo, hoje: date) -> dict:
    """Semanas seguidas com pelo menos uma corrida.

    A semana atual ainda está em aberto: sem corrida nela, a sequência das anteriores continua
    valendo (e `em_risco` avisa que é preciso correr até domingo para mantê-la).
    """
    semanas = {inicio_semana(dia_local(r["started_at"], tz)) for r in runs}
    esta = inicio_semana(hoje)
    corrida_nesta = esta in semanas

    atual = 0
    s = esta if corrida_nesta else esta - timedelta(days=7)
    while s in semanas:
        atual += 1
        s -= timedelta(days=7)

    recorde, corrente, anterior = 0, 0, None
    for s in sorted(semanas):
        corrente = corrente + 1 if anterior and s - anterior == timedelta(days=7) else 1
        recorde = max(recorde, corrente)
        anterior = s

    # As últimas 8 semanas, da mais antiga à atual: o "calendário" da sequência
    ultimas = [esta - timedelta(days=7 * k) in semanas for k in range(7, -1, -1)]
    return {"semanas": atual, "recorde": recorde, "esta_semana": corrida_nesta,
            "em_risco": atual > 0 and not corrida_nesta, "ultimas": ultimas}


# ---------------------------------------------------------------- medalhas

def _limiar(id_, titulo, descricao, icone, valores: list[tuple[date, float]], alvo: float, formato) -> dict:
    """Medalha que se ganha quando o acumulado (ou o máximo) de `valores` chega a `alvo`.
    `valores` vem em ordem cronológica, com o valor já acumulado em cada data."""
    obtida = next((d for d, v in valores if v >= alvo), None)
    atual = valores[-1][1] if valores else 0.0
    return {"id": id_, "titulo": titulo, "descricao": descricao, "icone": icone,
            "obtida_em": obtida, "progresso": 1.0 if obtida else min(1.0, atual / alvo),
            "falta": None if obtida else formato(alvo - atual)}


def _km(v: float) -> str:
    # 1206.1 → "faltam 1.206,1 km"
    return "faltam " + f"{v:,.1f}".replace(",", " ").replace(".", ",").replace(" ", ".") + " km"


def _vezes(v: float) -> str:
    n = math.ceil(v)
    return f"falta{'m' if n > 1 else ''} {n}"


def medalhas(runs: Sequence[dict], tz: ZoneInfo, hoje: date) -> list[dict]:
    rs = sorted(runs, key=lambda r: r["started_at"])
    dias = [dia_local(r["started_at"], tz) for r in rs]

    def maior(km_: float):
        """Uma corrida com pelo menos `km_` km (o máximo até cada data)."""
        out, m = [], 0.0
        for d, r in zip(dias, rs):
            m = max(m, r["distance_m"] / 1000)
            out.append((d, m))
        return out

    acumulado, total = [], 0.0
    for d, r in zip(dias, rs):
        total += r["distance_m"] / 1000
        acumulado.append((d, total))
    contagem = [(d, i + 1) for i, d in enumerate(dias)]

    cedo, n_cedo = [], 0
    for d, r in zip(dias, rs):
        h = r["started_at"].astimezone(tz)
        if h.hour * 60 + h.minute < 6 * 60 + 30:
            n_cedo += 1
        cedo.append((d, n_cedo))

    # Melhor mês em km até cada data
    mes_km: dict[tuple[int, int], float] = {}
    melhor_mes, mm = [], 0.0
    for d, r in zip(dias, rs):
        k = (d.year, d.month)
        mes_km[k] = mes_km.get(k, 0.0) + r["distance_m"] / 1000
        mm = max(mm, mes_km[k])
        melhor_mes.append((d, mm))

    # Ritmo abaixo de 5'00"/km numa corrida de 5 km ou mais (1 = conseguiu)
    rapido, ok = [], 0.0
    for d, r in zip(dias, rs):
        if r["distance_m"] >= 5000 and r["duration_s"] / (r["distance_m"] / 1000) < 300:
            ok = 1.0
        rapido.append((d, ok))

    # Semanas seguidas (o recorde até cada semana)
    semanas_seq, seq, anterior, rec = [], 0, None, 0
    for s in sorted({inicio_semana(d) for d in dias}):
        seq = seq + 1 if anterior and s - anterior == timedelta(days=7) else 1
        rec = max(rec, seq)
        anterior = s
        semanas_seq.append((s + timedelta(days=6) if s + timedelta(days=6) <= hoje else hoje, float(rec)))

    lista = [
        _limiar("primeira", "Primeiro passo", "Sua primeira corrida no app", "passo", contagem, 1, _vezes),
        _limiar("5k", "5 km", "Uma corrida de 5 km ou mais", "dist", maior(5), 5, _km),
        _limiar("10k", "10 km", "Uma corrida de 10 km ou mais", "dist", maior(10), 10, _km),
        _limiar("meia", "Meia maratona", "Uma corrida de 21,1 km ou mais", "dist", maior(MEIA_M / 1000),
                MEIA_M / 1000, _km),
        _limiar("maratona", "Maratona", "Uma corrida de 42,2 km ou mais", "dist", maior(MARATONA_M / 1000),
                MARATONA_M / 1000, _km),
        _limiar("sub5", "Abaixo de 5'/km", "5 km ou mais com ritmo médio abaixo de 5'00\"/km", "raio", rapido, 1,
                lambda _: "ainda não"),
        _limiar("100km", "100 km", "100 km somados no app", "soma", acumulado, 100, _km),
        _limiar("500km", "500 km", "500 km somados no app", "soma", acumulado, 500, _km),
        _limiar("1000km", "1.000 km", "1.000 km somados no app", "soma", acumulado, 1000, _km),
        _limiar("2500km", "2.500 km", "2.500 km somados no app", "soma", acumulado, 2500, _km),
        _limiar("mes100", "Mês de 100 km", "100 km dentro de um mesmo mês", "calendario", melhor_mes, 100, _km),
        _limiar("50corridas", "50 corridas", "50 treinos registrados", "contagem", contagem, 50, _vezes),
        _limiar("100corridas", "100 corridas", "100 treinos registrados", "contagem", contagem, 100, _vezes),
        _limiar("madrugador", "Madrugador", "10 corridas começando antes das 6h30", "sol", cedo, 10, _vezes),
        _limiar("seq8", "8 semanas seguidas", "Correr ao menos uma vez por semana, 8 semanas sem falhar",
                "chama", semanas_seq, 8, lambda v: f"faltam {math.ceil(v)} semanas"),
        _limiar("seq26", "Meio ano sem parar", "26 semanas seguidas com corrida", "chama", semanas_seq, 26,
                lambda v: f"faltam {math.ceil(v)} semanas"),
    ]
    # Ganhas primeiro (a mais recente no topo); depois as que estão mais perto
    return sorted(lista, key=lambda m: (m["obtida_em"] is None, -(m["obtida_em"] or date.min).toordinal(),
                                        -m["progresso"]))


# ---------------------------------------------------------------- desafio do mês

def desafio_do_mes(runs: Sequence[dict], tz: ZoneInfo, hoje: date) -> dict:
    """Meta de km do mês: 10% acima da média dos 3 meses anteriores, em dezenas (mínimo 40 km)."""
    inicio = hoje.replace(day=1)
    fim = soma_meses(inicio, 1)
    antes = soma_meses(inicio, -3)
    km_mes = sum(r["distance_m"] for r in runs if inicio <= dia_local(r["started_at"], tz) < fim) / 1000
    km_3m = sum(r["distance_m"] for r in runs if antes <= dia_local(r["started_at"], tz) < inicio) / 1000
    meta = max(40, math.ceil(km_3m / 3 * 1.1 / 10) * 10)
    return {
        "titulo": f"{meta} km em {MESES[hoje.month - 1]}", "meta_km": meta, "km": km_mes,
        "progresso": min(1.0, km_mes / meta), "dias_restantes": (fim - hoje).days - 1,
        "batido": km_mes >= meta,
    }
