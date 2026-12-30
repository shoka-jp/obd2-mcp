# Si la conexión falla (guía rápida en español)

[English / 日本語](./troubleshooting.md) | **Español** ([índice](./README.es.md))

Este proyecto todavía no ha verificado ninguna combinación real de vehículo y adaptador. Los pasos siguientes son indicaciones generales del sistema operativo y de ELM327, no afirmaciones de compatibilidad comprobada. Trabaja con el vehículo aparcado en un lugar seguro, el contacto puesto y el motor apagado o al ralentí al aire libre.

Es una versión breve de la [guía en inglés y japonés](./troubleshooting.md): solo los fallos más habituales y el siguiente paso. La traducción no ha sido revisada por un hablante nativo; si algo no está claro, la versión en inglés es la referencia. Los nombres de las herramientas y los mensajes de error aparecen en inglés, tal como los muestra el programa.

## Antes de nada: prueba sin coche

Si el servidor no arranca, compruébalo primero sin adaptador con `obd2-mcp --demo --summary` (o con la [prueba sin coche](./try-mock.es.md)). Un mensaje que nombra un ajuste, como `Invalid OBD2MCP_BAUD` o `Unknown argument`, señala un problema de configuración, no del adaptador.

## Si el servidor no arranca en Claude Desktop o no aparecen las herramientas

Son comprobaciones generales para un servidor que se inicia desde `claude_desktop_config.json`. La ubicación de los registros y el reinicio siguen la documentación de Model Context Protocol (consultada el 2026-12-03); no se han probado con obd2-mcp en Claude Desktop.

- **Reinicia por completo.** Sal de Claude Desktop (cerrar la ventana no basta) y ábrelo de nuevo. La configuración solo se lee al arrancar.
- **Mira los registros.** Claude Desktop guarda los registros de MCP en `~/Library/Logs/Claude` (macOS), `%APPDATA%\Claude\logs` (Windows) y `~/.config/Claude/logs` (Linux). `mcp.log` recoge las conexiones y sus fallos; `mcp-server-obd2.log` contiene lo que el servidor escribió en su salida de error. El nombre del archivo depende del nombre del servidor en la configuración (`obd2` en el ejemplo).
- **Comprueba Node.js.** `node --version` debe mostrar 22 o 24, las versiones con las que se prueba este proyecto.
- **Ejecuta el mismo comando en una terminal.** Usa el comando de la [prueba sin coche](./try-mock.es.md). Si también falla ahí, la causa es Node.js, npm o la red, no Claude Desktop, y el mensaje de la terminal es el que hay que leer.
- **Si no se encuentra `npx`.** Hay más detalles, incluida la configuración para Windows, en la [guía completa](./troubleshooting.md#the-server-does-not-start-in-claude-desktop-or-no-tools-appear) (en inglés y japonés).

Los registros pueden contener tu nombre de usuario y rutas de carpetas. Elimínalos antes de pegar un registro en un issue.

## 1. No se encuentra el adaptador

- Pídele a Claude: *«Conéctate al adaptador de mi coche.»* Usa `find_adapter` para revisar los puertos que parecen un adaptador y `use_adapter` para conectarse.
- Si no encuentra nada, pídele que ejecute `list_serial_ports`, o ejecuta `obd2-mcp --list-ports`. Para saber cuál es el adaptador, desenchúfalo (o desemparéjalo), vuelve a listar y mira qué entrada ha desaparecido.
- Un adaptador **solo Bluetooth LE** (BLE) no aparece como puerto serie en el ordenador. Ni la extensión de Claude Desktop ni el plugin de Claude Code pueden usarlo. Sin ellos, obd2-mcp puede conectarse a él desde la v0.10.0 de forma experimental, con un paquete adicional y sin haberse probado con un adaptador real; no hay que emparejarlo. Consulta [cómo prepararlo](./adapters.es.md#adaptadores-solo-bluetooth-le-experimental). Sin instalar nada, [una página en el navegador](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.html) (en inglés) también puede leer el coche con él; tampoco se ha probado con uno real.
- **Bluetooth en Windows:** un adaptador emparejado puede recibir dos puertos COM. En los ajustes de Bluetooth → Más opciones de Bluetooth → Puertos COM, usa el marcado como **saliente** (*Outgoing*).
- **Bluetooth en macOS:** si un puerto `/dev/tty.*` se queda esperando sin respuesta, prueba el `/dev/cu.*` correspondiente.
- **Bluetooth en Linux:** emparejarlo no crea por sí solo un puerto serie; hay que asignarlo con `rfcomm`. Los pasos están en la [guía completa](./troubleshooting.md#bluetooth-adapters) (en inglés y japonés; no probados con un adaptador real).
- **Un adaptador con dos nombres,** como `Android-Vlink` e `IOS-Vlink`: empareja el que lleva «Android», también en un Mac o en un ordenador con Windows. El que lleva «IOS» es Bluetooth LE y no se empareja ([nombres de los adaptadores Vgate](./adapters.md#two-names-for-one-adapter), en inglés y japonés).
- Si al emparejar se pide un PIN, los adaptadores ELM327 suelen usar `1234` o `0000`; el manual del adaptador indica el correcto.

## 2. El puerto existe, pero no se puede abrir

- **Windows:** `Access denied` o un puerto ocupado suele significar que otro programa (por ejemplo, una aplicación de diagnóstico) tiene abierto el puerto COM. Ciérralo e inténtalo de nuevo.
- **Linux:** `Permission denied` en `/dev/ttyUSB0`, `/dev/ttyACM0` o `/dev/rfcomm0` suele significar que tu usuario no está en el grupo de los puertos serie. En Debian y Ubuntu: `sudo usermod -aG dialout $USER`, y después cierra la sesión y vuelve a entrar. Otras distribuciones pueden usar otro grupo, como `uucp`.
- Si el adaptador responde con caracteres sin sentido o no responde, prueba `OBD2MCP_BAUD=115200` o `9600`. El valor por defecto es 38400.

## 3. Adaptador WiFi

- El ordenador debe conectarse a la red WiFi del propio adaptador. Mientras tanto es habitual quedarse sin internet, y entonces Claude no puede responder: hace falta otra conexión al mismo tiempo, por ejemplo un móvil conectado por cable USB (no probado).
- Después pídele a Claude que se conecte: `find_adapter` con `include_wifi` prueba las direcciones de fábrica habituales (`192.168.0.10:35000`, y `192.168.0.74:23` para OBDLink MX WiFi) enviando solo el comando de identificación. Si el tuyo usa otra dirección, consulta el manual.
- Una conexión que no se acepta en 10 segundos falla por tiempo de espera. Comprueba la red, la dirección y que un cortafuegos no bloquee la conexión.

## 4. El adaptador responde, pero el vehículo no

- `connection_status` solo confirma el adaptador (`vehicle_communication: not_checked`).
- `UNABLE TO CONNECT`, `BUS INIT: ...ERROR` o `CAN ERROR` suelen significar que el adaptador no ha podido comunicarse con el vehículo: comprueba que el contacto está puesto y que el adaptador está bien encajado en el puerto OBD-II.
- **Muchos coches eléctricos y algunos de los más nuevos** no responden a las peticiones OBD-II habituales, ni siquiera con el contacto puesto. Los más nuevos siguen una norma más reciente (SAE J1979-2) que obd2-mcp todavía no puede leer. Eso no dice nada sobre los códigos de avería: un taller puede leerlos.
- `NO DATA` en una lectura significa que el vehículo no respondió a esa petición. Ejecuta `read_supported_pids` y pide solo los sensores compatibles. **Una lectura que falta no es un resultado correcto.**
- Algunos adaptadores, incluidas las copias baratas, no admiten todos los comandos ELM327.

## 5. Después de un corte o un tiempo de espera

Si se quitó el contacto, vuelve a ponerlo. Después pídele a Claude: *«Vuelve a conectarte al adaptador.»* La herramienta `reconnect` cierra la conexión, la abre de nuevo e inicializa el adaptador sin reiniciar nada; no se envía nada al coche. Si desenchufaste el adaptador, vuelve a enchufarlo antes; con Bluetooth clásico, comprueba que sigue emparejado; con WiFi, que el ordenador sigue en la red del adaptador. Si no funciona, desenchufa el adaptador unos segundos, vuelve a enchufarlo y reconecta otra vez. Si tampoco funciona, reinicia el servidor MCP (en Claude Desktop, desactiva y vuelve a activar la extensión obd2-mcp).

## Seguridad

- Que el adaptador se conecte no confirma que haya comunicación con el vehículo, ni que ese vehículo o adaptador sea compatible.
- No borres códigos para «arreglar» un problema de conexión o un testigo encendido. Por defecto el servidor solo lee, y el borrado en un vehículo real está desactivado salvo que lo actives y lo confirmes expresamente.
- No uses el asistente mientras conduces. Ante una avería que afecte a frenos, dirección, airbags o al sistema de alta tensión de un vehículo eléctrico, consulta a un profesional cualificado.

## Cuéntanos qué pasó

Abre un [informe de configuración real](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml) con el sistema operativo, el tipo y modelo de adaptador, el tipo de conexión, lo que ejecutaste y el texto del error. También ayuda cuando algo funciona. Puedes escribir en español. Elimina antes el VIN o número de chasis, la matrícula, nombres, datos de contacto, credenciales y direcciones de red privadas.
