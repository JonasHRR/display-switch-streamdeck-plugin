# Display Switch für Stream Deck

1. `DisplaySwitch.streamDeckPlugin` öffnen und die Installation in Stream Deck bestätigen.
2. Unter **Display Switch** die Aktion **Monitor umschalten** auf eine Taste ziehen.
3. Unter **Monitore für diese Taste** die gewünschten Anzeigen auswählen. Für einzeln schaltbare Monitore je eine Taste anlegen.

Sind alle ausgewählten Anzeigen aktiv, deaktiviert die Taste diese Anzeigen in Windows. Ist mindestens eine ausgewählte Anzeige inaktiv, aktiviert die Taste die gesamte Auswahl. Mindestens eine Anzeige bleibt aktiv. Ein deaktivierter Monitor kann daraufhin in den Standby wechseln, abhängig von seinem Modell und Eingang.

Display Switch speichert die Desktop-Anordnung vor dem ersten Abschalten. Sobald die entsprechenden Anzeigen wieder aktiv sind, setzt das Plugin ihre Positionen, die Desktop-Auflösung, die Ausrichtung und den Hauptmonitor auf den gespeicherten Stand zurück. Wenn währenddessen eine Anzeige fehlt, kann Windows eine vorübergehend zusammenhängende Anordnung benötigen. Für eine neue Ausgangsanordnung zuerst die per Taste deaktivierten Anzeigen wieder einschalten und die Anordnung anschließend in Windows anpassen. Beim nächsten Abschalten übernimmt das Plugin die neuen Positionen.

Das Plugin verwendet die Windows-Anzeigekonfiguration und die von Stream Deck bereitgestellte Node.js-20-Laufzeit. Der WebSocket-Client `ws` ist im Paket enthalten. Das Plugin setzt einen erweiterten Desktop, Windows 10 oder neuer und Stream Deck 7.6 oder neuer voraus. Die gespeicherten Positionen liegen in `%LOCALAPPDATA%\DisplaySwitchStreamDeck\layout.json`. Stream Deck speichert die Auswahl pro Taste.

## Aus dem Quellcode bauen

Im Projektordner `powershell -ExecutionPolicy Bypass -File .\build.ps1` ausführen. Der Build verwendet den mit Windows bereitgestellten .NET-Framework-C#-Compiler und erzeugt `dist\DisplaySwitch.streamDeckPlugin`.
