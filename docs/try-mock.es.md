# Probar el diagnóstico sin coche (guía rápida en español)

[English / 日本語](./try-mock.md) | **Español** ([índice](./README.es.md))

Esta guía usa datos simulados, no un vehículo real. Solo cubre la prueba con el vehículo simulado. También hay guías rápidas en español para [elegir un adaptador](./adapters.es.md), [resolver fallos de conexión](./troubleshooting.es.md) y [revisar un coche de segunda mano](./used-car-check.es.md); el resto de la documentación de obd2-mcp está en [inglés](../README.md) y [japonés](../README.ja.md). Los resultados de las herramientas y el resumen de la demo se muestran en inglés (o en japonés con `--lang ja`); todavía no hay salida en español, aunque puedes pedirle a tu asistente que te responda en español.

Una ejecución correcta no es un diagnóstico y no demuestra que un vehículo o un adaptador real sea compatible. obd2-mcp todavía no se ha verificado en un vehículo real.

## Ejecutar la demo sin cliente de IA

No hace falta cliente de IA, coche ni adaptador. Con Node.js 22 o 24 y npm, ejecuta directamente el paquete de la versión publicada, sin Git:

```bash
npm exec --yes --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.10.0/obd2-mcp-0.10.0.tgz -- obd2-mcp --demo --summary
```

El comando descarga el paquete, muestra observaciones simuladas y termina: un código almacenado `P0420`, datos congelados (freeze frame) a 98 km/h y 2210 rpm, y lecturas actuales a 0 km/h y unas 740 rpm. Puedes ver un [ejemplo de la salida](./demo-results.md) (en inglés y japonés).

O bien, desde el código fuente (requiere Git):

```bash
git clone https://github.com/shoka-jp/obd2-mcp.git
cd obd2-mcp
npm ci
npm run demo
```

## Opcional: conectar un cliente MCP

Todas las opciones empiezan con el vehículo simulado. Si Claude ofrece conectarse antes a un coche real, di que quieres practicar con el simulado.

- **Claude Desktop:** descarga `obd2-mcp-0.10.0.mcpb` desde la [versión v0.10.0](https://github.com/shoka-jp/obd2-mcp/releases/tag/v0.10.0) y ábrelo con Claude Desktop. No hace falta terminal.
- **Claude Code, sin Git:** después de ejecutar la demo anterior una vez (para que npm tenga el paquete en caché), registra el mismo paquete:

  ```bash
  claude mcp add obd2 --env OBD2MCP_CONNECTION=mock -- npx -y --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.10.0/obd2-mcp-0.10.0.tgz obd2-mcp
  ```

  En Windows nativo (no WSL), escribe `cmd /c` antes de `npx`.
- **Otros clientes y uso desde el código fuente:** consulta la [guía en inglés](./try-mock.md#optional-connect-an-mcp-client) y el [README](../README.md).

Si ya hay un servidor registrado con el nombre obd2, revisa su configuración antes de cambiarla y confirma que la conexión es `mock` antes de continuar.

## Tres preguntas para empezar

También puedes usar el prompt guiado del servidor `check_engine_light` (en Claude Code: `/mcp__obd2__check_engine_light`), que sigue una secuencia parecida.

1. «Usa connection_status y read_dtcs en el vehículo simulado. Muestra los resultados de las herramientas separados de tu interpretación.»
2. «Lee el freeze frame y los datos en vivo. ¿Qué observaciones ayudan a investigar el código almacenado y qué información falta todavía?»
3. «Resume las observaciones, las posibles explicaciones y lo que habría que verificar en un vehículo real. No borres ningún código.»

El escenario simulado por defecto es un sedán con el motor caliente al ralentí, con un P0420 almacenado y el testigo de avería encendido. Que la demo funcione significa que las herramientas devuelven datos de diagnóstico simulados; no establece la causa de una avería real ni demuestra la compatibilidad de un adaptador.

Para explorar otros casos simulados, define `OBD2MCP_MOCK_SCENARIO` como `healthy`, `misfire`, `lean`, `evap`, `cleared`, `partial` o `diesel` en el entorno del servidor MCP y reinícialo. La configuración y las limitaciones están en [mock scenarios](../README.md#try-another-mock-scenario) (en inglés). Son ejemplos didácticos sintéticos, no diagnósticos ni perfiles de vehículos verificados.

Hay una pregunta de ejemplo para cada escenario en la [guía en inglés y japonés](./try-mock.md#a-question-to-try-in-each-scenario).

### El informe lee algunos sensores más según el código

Con los sensores por defecto, `read_diagnostic_report` intenta leer además unos pocos sensores relacionados cuando hay ciertos códigos almacenados, pendientes o permanentes, y conserva solo los que el vehículo responde. Con el P0420 del escenario por defecto, por ejemplo, pide los voltajes de las sondas de oxígeno del banco 1 (`o2_b1s1_voltage`, `o2_b1s2_voltage`) y las temperaturas del catalizador del banco 1 (`catalyst_temp_b1s1`, `catalyst_temp_b1s2`; el coche simulado responde solo a la primera). El escape está muy caliente: no lo toques para comprobarlo. El campo `added_for_codes` de la sección de datos en vivo indica qué sensores se añadieron y cuáles no respondieron; muchos coches no los comunican. Una sola lectura no confirma ni descarta una avería. La tabla completa de códigos y sensores está en [One-call evidence report](../README.md#one-call-evidence-report) (en inglés).

### Comparar dos informes

El vehículo simulado también es un lugar seguro para ver cómo se lee una comparación de antes y después. Pregunta por orden:

1. «Recoge un informe de diagnóstico del vehículo simulado.»
2. «Borra los códigos del vehículo simulado.» El asistente te pide confirmación antes de borrar.
3. «Recoge otro informe y compáralo con el anterior.»

Con el escenario por defecto, `compare_diagnostic_reports` muestra que el P0420 ha desaparecido, que el testigo está apagado y que los monitores de preparación vuelven a estar incompletos. Así se ve un borrado reciente de códigos, no una reparación. Aquí el borrado solo cambia el vehículo simulado. En un coche real, el borrado de códigos está desactivado salvo que lo actives, y borrar elimina los datos congelados (freeze frame) y reinicia los monitores de preparación. Para comparar informes de un coche real en días distintos, consulta «See what changed» en [One-call evidence report](../README.md#one-call-evidence-report) (en inglés).

### Practicar una nota para el taller

El vehículo simulado también sirve para ver cómo es una nota para el taller antes de necesitarla. Usa el prompt guiado `workshop_handover` (en Claude Code: `/mcp__obd2__workshop_handover`; puedes añadir los síntomas y el idioma de la respuesta) o pídelo con tus propias palabras:

«Prepara una nota para el taller con los datos del vehículo simulado. Empieza con una nota breve de presentación y después muestra el informe con formato sin cambios. Mantén el freeze frame separado de las lecturas en vivo y no añadas un diagnóstico.»

El prompt le pide a Claude que recoja un informe de diagnóstico (`read_diagnostic_report`), ponga delante una nota breve con preguntas para el taller y muestre la versión legible (`format_diagnostic_report`). No pide el VIN ni el número de chasis, ni borra códigos. El informe con formato solo existe en inglés o en japonés; la nota breve sí puede ir en español si lo pides. La redacción de la nota varía y aquí todo describe el vehículo simulado. Con un coche real, lee la nota antes de compartirla: el texto de error del adaptador puede contener datos del dispositivo. Este ejemplo no se ha ejecutado en un cliente MCP.

## Seguridad

- Por defecto el servidor solo lee. No hay ninguna herramienta para enviar comandos arbitrarios al vehículo.
- El borrado de códigos en un vehículo real está desactivado salvo que lo actives y lo confirmes expresamente. Borrar códigos también reinicia los monitores de preparación (readiness) y puede ocultar información que el taller necesita; no lo hagas antes de una inspección ni para «arreglar» un testigo encendido.
- No uses el asistente mientras conduces. Ante una avería que afecte a frenos, dirección, airbags o al sistema de alta tensión de un vehículo eléctrico, consulta a un profesional cualificado.

Los detalles están en la sección [Safety and scope](../README.md#safety-and-scope) del README (en inglés).

## Si no funciona

Comprueba que Node.js está disponible y que el cliente puede iniciar el servidor MCP. Para un adaptador real, consulta la [guía rápida si la conexión falla](./troubleshooting.es.md). En un [informe de error](https://github.com/shoka-jp/obd2-mcp/issues/new?template=bug_report.md) incluye la versión del paquete, el cliente, el sistema operativo, los pasos exactos para reproducirlo y la salida de error sin datos sensibles. Puedes escribir en español. Nunca publiques un VIN, un número de chasis ni credenciales.

## Siguientes pasos

- Explora [automotive-ai-skills](https://github.com/shoka-jp/automotive-ai-skills/blob/main/README.es.md), con guías de diagnóstico y mantenimiento en español.
- ¿Quieres leer tu propio coche? Mira antes [qué tipo de adaptador elegir y cómo conectarlo](./adapters.es.md).
- ¿Vas a ver un coche usado? Lee antes [cómo revisar un coche de segunda mano](./used-car-check.es.md).
- ¿Has probado un adaptador real? Envía un [informe de configuración real](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml).
