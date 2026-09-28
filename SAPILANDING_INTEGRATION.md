# Napojení SapiLanding → SapiCRM

Leady z registračního formuláře na [SapiLanding](https://github.com/stufman007/sapilanding)
se ukládají do tohoto CRM přes standardní **Twenty REST API** — žádné úpravy
kódu CRM nejsou potřeba.

## Jak to funguje

```
formulář (SapiLanding) ──POST /api/register──> bridge handler (api/register.js)
                                                      │  Bearer API key
                                                      ▼
                                             Twenty REST API (/rest/*)
```

Bridge handler žije v repu SapiLanding (`api/register.js`) a pro každou
registraci provede:

1. `GET /rest/people?filter=emails.primaryEmail[eq]:"…"` — dedupe podle e-mailu.
2. Pokud osoba neexistuje: volitelně `GET/POST /rest/companies` (dohledání či
   založení firmy podle názvu) a `POST /rest/people` (jméno, e-mail, vazba na firmu).
3. `POST /rest/notes` + `POST /rest/noteTargets` — ke každé registraci (i od už
   známé osoby) připojí poznámku s produktem, zprávou, časem GDPR souhlasu
   a zdrojem `sapilanding`.

Záznamy vytvořené přes API mají v Twenty `createdBy.source = API`, takže jde
snadno filtrovat, které kontakty přišly z landing page.

## Co nastavit na straně CRM

1. **Vytvořit API klíč**: Settings → APIs → Create API key.
2. Klíč předat hostingu landing page jako ENV proměnnou `TWENTY_API_KEY`
   (spolu s `TWENTY_API_URL` = base URL této instance CRM).

CORS řeší bridge handler (formulář nikdy nevolá CRM přímo z prohlížeče),
takže na straně Twenty není potřeba nic povolovat.

## Kde leady v CRM najdeš

- **People** — nový kontakt s e-mailem a případnou vazbou na firmu.
- **Companies** — firma z formuláře (pokud byla vyplněná a neexistovala).
- **Notes** na detailu osoby — „Registrace z landing page — <produkt>“
  se zprávou, souhlasem a zdrojem.
