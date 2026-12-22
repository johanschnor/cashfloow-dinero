# Cashfloow til Dinero

Spørg Claude, om pengene slår til. Cashfloow læser regnskabet i Dinero og giver Claude færdige analyser i stedet for rå data. Gratis, åben kildekode (MIT), kører på din egen computer.

- 13 ugers likviditetsprognose med risiko, laveste punkt og "hvad nu hvis"
- kunder der binder penge, og hvem der er blevet langsommere til at betale
- ubetalte fakturaer og betalingstid pr. måned
- leverandører, og regninger der betales for tidligt
- salgsprognoser med målt usikkerhed, og salg pr. vare
- mulige dobbeltfakturaer og usædvanlige beløb

Ikke tilknyttet Dinero eller Visma.

*In English: cash forecasts and receivables analysis for the Danish accounting system Dinero. Set `CASHFLOOW_LANG=en` for English tools and answers.*

## Privatliv

- **Privatpersoner er skjult.** Claude ser `[[PERSON_1]]` i stedet for navnet, og du kan spørge videre med koden. Firmanavne vises. Dineros egen markering af privatpersoner bruges; mangler den, vurderes navnet, og det kan tage fejl.
- **Kun læsning.** Cashfloow sender kun GET-kald til Dinero og beder om læseadgang.
- **Telefon, mail og adresser hentes ikke.**
- **Intet mellemled.** Data går fra Dinero til din computer. Analysernes resultater går til Claude.
- **Lokal cache.** Betalte bilag huskes i `~/.cashfloow/`, så de ikke skal hentes igen: id'er, datoer og beløb, ingen navne og ingen nøgler. Slå den fra med `CASHFLOOW_CACHE=off`.
- **Lokal log.** `~/.cashfloow/audit.jsonl` viser, hvornår hvert værktøj blev kaldt, og hvor mange værdier der blev skjult, aldrig selve værdierne. Slå den fra med `CASHFLOOW_AUDIT_LOG=off`.

Privat-tilstand kan slås fra med `CASHFLOOW_PRIVACY=off`.

## Kom i gang

Du skal have Dinero Pro eller Total.

1. Log ind i Dinero, og gå til **Integrationer → Se og opret API-nøgler → Personlig integration**.
2. Vælg **Anmod om API-credentials**. Du får et client id og en client secret. Lav også en API-nøgle til virksomheden.
3. Installér Cashfloow på en af de to måder herunder, og indsæt nøglerne der. Skriv dem aldrig i chatten.

**Claude Desktop:** hent [cashfloow-dinero.mcpb](https://github.com/johanschnor/cashfloow-dinero/releases/latest/download/cashfloow-dinero.mcpb), dobbeltklik, og udfyld felterne.

**Andre MCP-klienter:**

```json
{
  "mcpServers": {
    "cashfloow-dinero": {
      "command": "npx",
      "args": ["-y", "cashfloow-dinero"],
      "env": {
        "DINERO_CLIENT_ID": "…",
        "DINERO_CLIENT_SECRET": "…",
        "DINERO_API_KEY": "…"
      }
    }
  }
}
```

Spørg så for eksempel: *"Brug Dinero: løber vi tør for penge de næste 13 uger?"* Uden nøgler virker eksempeldata.

**Første hentning tager tid.** Dinero tillader 60 kald i minuttet, og betalingsdatoer skal læses bilag for bilag. Regn med cirka et minut pr. 50 salgsfakturaer og pr. 25 købsbilag fra de seneste 14 måneder. Claude får besked om, hvor langt den er. Derefter læses kun nye og åbne bilag.

## Sådan regnes der

| Tal | Kilde i Dinero |
|---|---|
| Kundernes betalingsvaner | betalingerne på hver faktura, 14 måneder tilbage; udligning med kreditnota tæller ikke som betaling |
| Leverandørbetalinger | betalingerne på hvert købsbilag på kredit |
| Banksaldo | årets posteringer på indbetalingskontiene, med primo |
| Moms | saldoen på momskontiene |
| Faste udgifter | andet, der har forladt banken de seneste 3 måneder; moms og overførsler mellem egne konti er trukket fra |

Alt er i DKK. Dinero har hverken lagerbeholdning eller kostpriser, så varer analyseres ud fra salget alene.

## Test nøglerne

Kør dette i en terminal med de tre variabler sat. Det viser antal og summer, ikke kundenavne:

```bash
npx -y cashfloow-dinero --check
```

## Udvikling

Analyserne kommer fra den åbne pakke [cashfloow](https://github.com/johanschnor/cashfloow). `npm install`, derefter `npm run build:mcpb`, som skriver `dist/cashfloow-dinero.mcpb`.
