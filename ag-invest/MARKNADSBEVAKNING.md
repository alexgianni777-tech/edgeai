# Marknadsbevakning

EdgeAI:s befintliga signalmotor och OMXS30:s rapportflöde är fortsatt avgränsade
till det svenska indexet. Separat research publiceras på
[EdgeAI Pages](https://alexgianni777-tech.github.io/edgeai/cross-asset.html).

- Nasdaq 100: kontantindexet NDX och 101 aktieserier från Nasdaqs daterade
  komponentlista (GOOG och GOOGL är två aktieslag i Alphabet).
- Råvaror: silver, guld, koppar, Brentolja, WTI-olja och naturgas. Yahoo-serierna
  är terminsproxyer, inte spot, termin med verifierad löptid eller handlade derivat.
- Varje rad visar status och, om data är användbar, aktuell datadag, momentum
  (21/63/126 sessioner), RSI och ATR. Pågående UTC-dag utesluts; sessionsstatus
  vid källan och kontraktsrullning är inte oberoende verifierade.
- Dagsjobbens resultat är bevakning, inte signaler eller bevisad lönsamhet.
  Om leverantören fallerar publiceras inga påhittade nivåer.
- `cross-asset-ndx.json` måste uppdateras efter verifiering mot Nasdaq före
  den årliga ombalanseringen 21 december. Priser döljs när listan passerat
  granskningsdatum. Historiska förstahandsdata och medlemskap måste användas
  för framtida backtester; dagens komponenter är inte historisk medlemsdata.

`node cross-asset-board-tests.js` testar medlemskap, datum, dubbletter och
leverantörsbortfall. `node prepare-pages.js` bygger den publika katalogen.
Ingen extern tjänst behövs för webbpubliceringen utöver GitHub Pages.
