#!/usr/bin/env python3
"""Gera PDFs SINTÉTICOS (dados fictícios) imitando o layout do Nubank, para testes locais.

Uso: python3 scripts/make_sample_pdfs.py <pasta_saida>
Requer reportlab. Os PDFs gerados não devem ser versionados (*.pdf está no .gitignore).
"""
import os
import sys

from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

FONT = "Sans"
for path in ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "C:/Windows/Fonts/arial.ttf"):
    if os.path.exists(path):
        pdfmetrics.registerFont(TTFont(FONT, path))
        break
else:
    FONT = "Helvetica"


def brl(cents, minus=False):
    s = f"{abs(cents) / 100:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    if cents < 0:
        return ("\u2212R$ " if minus else "-R$ ") + s
    return "R$ " + s


def text(c, x, y, s, size=9, right=False):
    c.setFont(FONT, size)
    if right:
        c.drawRightString(x, y, s)
    else:
        c.drawString(x, y, s)


def fatura(path):
    W, H = A4
    holders = [
        ("Douglas Cristiano", [
            ("30 OUT", "6940", "Supermercado Dia", 18745),
            ("01 NOV", "6940", "Ifd*Ifood Club", 595),
            ("02 NOV", "6940", "Uber *Trip Help.Uber.Com", 2390),
            ("03 NOV", "6940", "Netflix.Com", 4490),
            ("05 NOV", "6940", "Uber *One Membership", 990),
            ("07 SET", "6940", "Mercadolivre*3produtos - Parcela 3/3", 5864),
            ("15 AGO", "6940", "Samsung Galaxy - Parcela 4/10", 24990),
            ("10 DEZ", "6940", "Notebook Dell - Parcela 12/12", 38000),
            ("11 NOV", "6940", "Drogasil 1234", 8732),
            ("12 NOV", "6940", "Posto Shell Ipiranga", 25000),
            ("13 NOV", "6940", "Danielledossantos", 6000),
            ("14 NOV", "6940", "Steam Purchase", 5999),
            ("15 NOV", None, "IOF de compra internacional", 210),
            ("16 NOV", "6940", "Petz", 18990),
            ("18 NOV", "6940", "Amazon Marketplace", 12990),
            ("20 NOV", "6940", "Estorno de \"Amazon Marketplace\"", -12990),
            ("21 NOV", "6940", "Smartfit", 12990),
            ("22 NOV", "6940", "Infpay* Larissa", 3500),
            ("24 NOV", "6940", "Spotify", 2190),
            ("25 NOV", None, "Google One", 999),
            ("26 NOV", "6940", "Restaurante Coco Bambu", 31240),
            ("27 NOV", "6940", "Loja XPTO 8812331 - Parcela 1/6", 15000),
        ]),
        ("Compras de Fulana Souza", [
            ("03 NOV", "1234", "Netflix.Com", 4490),
            ("08 NOV", "1234", "Renner Shopping", 19990),
            ("19 NOV", "1234", "Boticario", 8990),
            ("27 NOV", "1234", "Disney Plus", 17990),
        ]),
    ]
    payments = [("05 NOV", "Pagamento em 05 NOV", -150000), ("20 NOV", "Pagamento em 20 NOV", -150000)]
    previous = 280000
    other = sum(v for _, txs in holders for _, _, d, v in txs if d.startswith("IOF"))
    compras = sum(v for _, txs in holders for _, _, d, v in txs if not d.startswith("IOF"))
    paid = -sum(v for _, _, v in payments)
    total = previous - paid + compras + other

    c = canvas.Canvas(path, pagesize=A4)
    # Página 1: cabeçalho, resumo em duas colunas e simulação de parcelamento
    text(c, 40, H - 40, "DOUGLAS C SILVA")
    text(c, 300, H - 40, "FATURA 06 DEZ 2026")
    text(c, 420, H - 40, "EMISSÃO E ENVIO 29 NOV 2026")
    text(c, 40, H - 80, f"Olá, Douglas. Esta é a sua fatura de dezembro, no valor de {brl(total)}", 11)
    text(c, 40, H - 100, "Data de vencimento: 06 DEZ 2026")
    y = H - 140
    text(c, 320, y + 20, "RESUMO DA FATURA ATUAL", 10)
    left = ["Pagamento mínimo: R$ 450,00", "Limite total: R$ 10.000,00", "", "", ""]
    right = [
        ("Fatura anterior", brl(previous)),
        ("Pagamento recebido", brl(-paid, minus=True)),
        ("Total de compras de todos os cartões", brl(compras)),
        ("Outros lançamentos", brl(other)),
        ("Total a pagar", brl(total)),
    ]
    for (label, value), l in zip(right, left):
        if l:
            text(c, 40, y, l)
        text(c, 320, y, label)
        text(c, 555, y, value, right=True)
        y -= 16
    y -= 20
    text(c, 40, y, "Simulação: parcele sua fatura")
    y -= 16
    for i, (d, v) in enumerate([("06 DEZ", 35000), ("06 JAN", 35000), ("06 FEV", 35000)]):
        text(c, 40, y, d)
        text(c, 90, y, f"Parcela {i + 1} de 12")
        text(c, 555, y, brl(v), right=True)
        y -= 14
    c.showPage()

    # Páginas de transações
    def header():
        text(c, 40, H - 40, "DOUGLAS C SILVA")
        text(c, 300, H - 40, "FATURA 06 DEZ 2026")
        text(c, 420, H - 40, "EMISSÃO E ENVIO 29 NOV 2026")

    header()
    y = H - 80
    text(c, 40, y, "TRANSAÇÕES DE 29 OUT A 29 NOV", 11)
    y -= 26
    page = 2
    sections = [(name, txs) for name, txs in holders] + [("Pagamentos", [(d, None, desc, v) for d, desc, v in payments])]
    for name, txs in sections:
        total_sec = sum(t[3] for t in txs)
        text(c, 40, y, name, 10)
        text(c, 555, y, brl(total_sec, minus=True), 10, right=True)
        y -= 18
        for d, card, desc, v in txs:
            if y < 60:
                text(c, 520, 30, f"{page} de 3")
                c.showPage()
                header()
                page += 1
                y = H - 80
            text(c, 40, y, d, 8.5)
            dy = 1  # descrição desalinhada em 1px, como nos PDFs reais
            if card:
                text(c, 90, y + dy, "•••• " + card, 8.5)
            text(c, 150, y + dy, desc, 8.5)
            text(c, 555, y, brl(v, minus=True), 8.5, right=True)
            y -= 15
        y -= 10
    c.showPage()
    c.save()
    return {"previous": previous, "paid": paid, "compras": compras, "other": other, "total": total}


def extrato(path):
    W, H = A4
    days = [
        ("01 NOV 2026", [
            ("in", "Transferência recebida pelo Pix", "EMPRESA EXEMPLO LTDA - 12.345.678/0001-90 - BCO DO BRASIL", 520000),
            ("out", "Pagamento de fatura", None, 280000),
        ]),
        ("03 NOV 2026", [
            ("out", "Compra no débito", "PADARIA PAO QUENTE", 2350),
            ("out", "Transferência enviada pelo Pix", "MARIANA COSTA - •••.123.456-•• - NU PAGAMENTOS - IP", 15000),
            ("out", "Aplicação RDB", None, 50000),
        ]),
        ("10 NOV 2026", [
            ("out", "Pagamento de boleto efetuado", "ENEL DISTRIBUICAO SAO PAULO", 18977),
            ("out", "Compra no débito", "SUPERMERCADO EXTRA", 32110),
            ("in", "Reembolso recebido pelo Pix", "LOJA EXEMPLO", 4990),
        ]),
    ]
    opening = 154321
    tin = sum(v for _, items in days for k, _, _, v in items if k == "in")
    tout = sum(v for _, items in days for k, _, _, v in items if k == "out")
    closing = opening + tin - tout
    c = canvas.Canvas(path, pagesize=A4)
    text(c, 40, H - 40, "Douglas C Silva")
    text(c, 380, H - 40, "01 DE NOVEMBRO DE 2026 a 30 DE NOVEMBRO DE 2026")
    y = H - 80
    for label, v, sign in [("Saldo inicial", opening, ""), ("Total de entradas", tin, "+ "), ("Total de saídas", tout, "- "), ("Saldo final do período", closing, "")]:
        text(c, 40, y, label)
        text(c, 555, y, sign + brl(v), right=True)
        y -= 16
    y -= 10
    text(c, 40, y, "Movimentações", 11)
    y -= 22
    for day, items in days:
        ins = [i for i in items if i[0] == "in"]
        outs = [i for i in items if i[0] == "out"]
        first = True
        for kind, group in (("in", ins), ("out", outs)):
            if not group:
                continue
            if first:
                text(c, 40, y, day, 10)
            label = "Total de entradas" if kind == "in" else "Total de saídas"
            text(c, 130, y, label)
            text(c, 555, y, ("+ " if kind == "in" else "- ") + brl(sum(g[3] for g in group))[3:], right=True)
            first = False
            y -= 16
            for _, desc, detail, v in group:
                text(c, 130, y, desc)
                text(c, 555, y, brl(v)[3:], right=True)
                y -= 13
                if detail:
                    text(c, 130, y, detail, 8)
                    y -= 13
            y -= 4
        text(c, 130, y, "Saldo do dia")
        text(c, 555, y, "9.999,99", right=True)
        y -= 20
    c.showPage()
    c.save()
    return {"opening": opening, "in": tin, "out": tout, "closing": closing}


if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else "."
    os.makedirs(out, exist_ok=True)
    print("fatura", fatura(os.path.join(out, "sintetica-fatura-nubank.pdf")))
    print("extrato", extrato(os.path.join(out, "sintetica-extrato-nubank.pdf")))
    # PDF "escaneado" (sem texto)
    c = canvas.Canvas(os.path.join(out, "sintetica-escaneada.pdf"), pagesize=A4)
    c.rect(50, 50, 300, 300, fill=1)
    c.showPage()
    c.save()
