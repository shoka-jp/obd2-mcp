# Revisar un coche de segunda mano con obd2-mcp (guía rápida en español)

[English / 日本語](./used-car-check.md) | **Español** ([índice](./README.es.md))

Este proyecto todavía no ha verificado ninguna combinación real de vehículo y adaptador. El ejemplo de más abajo procede del vehículo simulado. Los resultados son observaciones, no un diagnóstico, y una lectura sin códigos de avería no significa que el coche esté en buen estado.

Es una versión breve de la [guía en inglés y japonés](./used-car-check.md). La traducción no ha sido revisada por un hablante nativo; si algo no está claro, la versión en inglés es la referencia. Los nombres de las herramientas y sus resultados aparecen en inglés, tal como los muestra el programa.

## Cuándo ayuda

- **Antes de comprar un coche usado.** Los códigos de avería se pueden borrar con una herramienta de diagnóstico, o desconectando la batería, poco antes de la visita. El testigo permanece apagado durante un tiempo. Dos cosas sobreviven: los **códigos permanentes** (`read_permanent_dtcs`), que siguen ahí hasta que el propio coche confirma la reparación, y los **monitores de preparación** (readiness), que siguen incompletos hasta que el coche ha circulado lo suficiente.
- **Después de una reparación.** Si un código permanente sigue presente después de que el taller haya borrado los códigos, el coche todavía no ha confirmado la reparación. No significa que la reparación haya fallado; normalmente desaparece solo tras circular con normalidad.

## En la visita

1. **Pide permiso al vendedor** para enchufar un adaptador OBD-II y leer datos. Solo lee; nunca borres códigos en un coche que no es tuyo.
2. Con el coche **aparcado**, enchufa el adaptador ELM327 en el puerto OBD-II, normalmente bajo el salpicadero en el lado del conductor. Pon el contacto, o deja el motor al ralentí al aire libre. Si aún no tienes adaptador, mira [qué tipo elegir](./adapters.es.md).
3. **Conéctate antes de leer.** Empareja un adaptador Bluetooth en los ajustes del ordenador y pídele a Claude: *«Conéctate al adaptador del coche.»* Espera a que diga que el adaptador responde. El ordenador necesita internet, por ejemplo del móvil. Claude Desktop empieza cada vez con el vehículo simulado (salvo que hayas cambiado **Adapter connection**): si una respuesta dice que los datos son simulados, no son de este coche.
4. En Claude Desktop, elige **used_car_check** entre los prompts de obd2-mcp en el menú de adjuntos (+). Opcionalmente añade lo que ha dicho el vendedor (por ejemplo, «sin testigos encendidos, batería cambiada la semana pasada») y el idioma de la respuesta.
5. Claude te pide que confirmes el permiso y después lee el informe de diagnóstico, los códigos permanentes y, si el coche lo admite, los ciclos de calentamiento y la distancia desde el último borrado de códigos, la distancia recorrida con el testigo encendido, el tiempo de funcionamiento del motor y el cuentakilómetros registrado por la centralita del motor (coches más recientes). Primero da un resumen breve y después las preguntas para el vendedor. Si se ha leído el cuentakilómetros, compáralo con el del cuadro: una diferencia grande es una pregunta para el vendedor, no una prueba, porque los módulos se pueden sustituir.
6. **Para la prueba de conducción, desenchufa el adaptador,** para que nada estorbe a los pedales. Ya aparcado, vuelve a enchufarlo y pídele a Claude que se conecte de nuevo y vuelva a leer. Recoge un segundo informe y lo compara con el primero (`compare_diagnostic_reports`): un código pendiente que aparece, o monitores que se completan, son más datos para decidir. Un solo trayecto puede no completar todos los monitores.
7. Desenchufa el adaptador, lleva las preguntas al vendedor, y deja que una inspección profesional previa a la compra revise lo que una lectura no puede ver.

## Pruébalo antes sin coche

En los ajustes de la extensión de Claude Desktop o del plugin de Claude Code, deja **Adapter connection** en `mock` y pon **Mock scenario** en `cleared`. En otros clientes, define `OBD2MCP_MOCK_SCENARIO=cleared`. Después ejecuta el prompt **used_car_check**; cuando Claude ofrezca conectarse a un coche real, di que quieres practicar con el simulado. Sin cliente de IA, la demo muestra el mismo coche simulado (Node.js 22 o 24; la salida está en inglés):

```bash
npm exec --yes --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.11.0/obd2-mcp-0.11.0.tgz -- obd2-mcp --demo --summary --scenario cleared
```

El coche simulado se ve así:

| Lectura | Valor simulado | Qué sugiere |
|---|---|---|
| Códigos almacenados y pendientes | ninguno, testigo apagado | Nada activo en este momento |
| Códigos permanentes | `P0420` | Se detectó un fallo de eficiencia del catalizador y su reparación aún no está confirmada |
| Monitores de preparación | catalizador, sistema evaporativo y sonda de oxígeno incompletos; el resto completos o no admitidos | Se borraron los códigos o se desconectó la batería hace poco, o el coche no ha circulado lo suficiente desde una reparación |
| Desde el último borrado de códigos | 1 ciclo de calentamiento, 12 km | Los códigos se borraron hace muy poco, con una herramienta de diagnóstico o (en muchos coches) al desconectar la batería |
| Distancia con el testigo encendido | 0 km | Vuelve a 0 al borrar los códigos, así que no indica cuánto tiempo estuvo encendido el testigo antes |

Preguntas útiles con este resultado: ¿cuándo se borraron los códigos o se cambió la batería, y por qué? ¿Se ha hecho algo en el catalizador o en las sondas de oxígeno, y hay facturas de la reparación? ¿Se puede conducir el coche más tiempo, o volver a revisarlo más adelante, antes de decidir? Un cambio de batería explica los monitores incompletos, pero no el `P0420` permanente.

Para practicar antes la comparación del paso 6, sigue [Comparar dos informes](./try-mock.es.md#comparar-dos-informes) con el vehículo simulado: verás cómo se lee un antes y un después. Ese ejercicio borra códigos solo en el vehículo simulado; en la visita no borres nada.

## Límites

- Muchos vehículos fabricados antes de 2010 aproximadamente no responden a la petición de códigos permanentes. La herramienta devuelve entonces `null`, que significa «desconocido», no «sin códigos».
- Los monitores marcados como `not_supported` no se aplican a ese coche. Algunos coches dejan normalmente un monitor incompleto, a menudo el EVAP.
- Muchos problemas mecánicos (suspensión desgastada, óxido, desgaste de la caja de cambios, reparaciones de accidentes) nunca generan un código de avería.

## Seguridad

- Lee solo con el permiso del vendedor y nunca borres códigos en un coche que no es tuyo. Por defecto el servidor solo lee, y el borrado en un vehículo real está desactivado salvo que se active y se confirme expresamente.
- No uses el asistente mientras conduces: lee con el coche aparcado, antes y después de la prueba de conducción.
- Una lectura sin códigos no sustituye a una inspección profesional previa a la compra. Ante cualquier duda sobre frenos, dirección, airbags o el sistema de alta tensión de un vehículo eléctrico, consulta a un profesional cualificado.

Si el adaptador no se conecta, consulta la [guía rápida si la conexión falla](./troubleshooting.es.md). Para practicar con otros casos simulados, mira la [prueba sin coche](./try-mock.es.md).
