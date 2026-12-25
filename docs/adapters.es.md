# Elegir y conectar un adaptador OBD-II (guía rápida en español)

[English / 日本語](./adapters.md) | **Español** ([índice](./README.es.md))

Este proyecto todavía no ha verificado ningún adaptador ni vehículo real, y no recomienda ningún producto concreto. Esta página explica qué tipos de adaptador pueden funcionar con obd2-mcp en un ordenador, para que no compres uno que no sirva.

Es una versión breve de la [guía en inglés y japonés](./adapters.md). El resto de la documentación de obd2-mcp está en [inglés](../README.md) y [japonés](../README.ja.md), salvo la [prueba sin coche](./try-mock.es.md), la [guía rápida si la conexión falla](./troubleshooting.es.md) y la [guía para revisar un coche de segunda mano](./used-car-check.es.md). La traducción no ha sido revisada por un hablante nativo; si algo no está claro, la versión en inglés es la referencia.

## Qué adaptadores pueden funcionar

obd2-mcp se comunica con adaptadores **compatibles con ELM327**, el tipo económico más habitual. Comprueba que la descripción del producto diga «ELM327». Lo siguiente que importa es **cómo se conecta al ordenador**:

| Conexión | ¿Funciona con obd2-mcp en un ordenador? | Notas |
|---|---|---|
| **Cable USB** | Sí | La opción más sencilla. El ordenador puede necesitar un controlador para el chip USB del adaptador (a menudo CH340, FTDI, PL2303 o CP210x); Windows suele instalarlo automáticamente. |
| **Bluetooth «clásico» (SPP)** | Sí | La caja indica «Bluetooth 2.0», «2.1» o «3.0», o que es para Windows. Se empareja en los ajustes de Bluetooth del ordenador cuando ya está enchufado al coche. En Linux, emparejarlo no crea por sí solo un puerto serie; hay que asignarlo con `rfcomm` como explica la [solución de problemas](./troubleshooting.md#bluetooth-adapters) (en inglés y japonés; no probado con un adaptador real). |
| **Solo Bluetooth LE** (a menudo indicado como «BLE» o «Bluetooth 4.0» y vendido para iPhone) | **Ni con la extensión de Claude Desktop ni con el plugin de Claude Code** | No aparece como puerto serie en el ordenador. Hay otras dos formas, todavía no probadas con un adaptador real: [una página en el navegador](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.html) (en inglés) y, desde la v0.10.0, obd2-mcp con un paquete adicional ([las dos](#adaptadores-solo-bluetooth-le-experimental)). Algunos adaptadores admiten los dos tipos de Bluetooth: busca «Windows» en la descripción. «Android» no basta, porque los móviles Android pueden usar los dos tipos. |
| **WiFi** | **Solo con una segunda conexión a internet** | El ordenador se conecta a la red WiFi del propio adaptador y entonces suele quedarse sin internet, que Claude necesita para responder. Hace falta otra conexión al mismo tiempo, por ejemplo un móvil conectado por cable USB (no probado). La dirección suele ser `192.168.0.10`, puerto `35000`; consulta el manual. |

**¿Solo tienes a mano un móvil Android?** [La página que lee un coche](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.html) (en inglés), abierta en Chrome, está hecha para leerlo con un adaptador Bluetooth de cualquiera de los dos tipos, sin obd2-mcp en un ordenador (todavía no probada con un adaptador real).

Las copias muy baratas a veces se comportan de forma poco fiable. Si la conexión sigue fallando incluso con el contacto puesto, la causa puede ser el propio adaptador.

### Adaptadores solo Bluetooth LE (experimental)

**Se ha comprobado únicamente con dispositivos Bluetooth simulados, no con un adaptador real.**

**En el navegador, sin instalar nada:** abre [la página que lee un coche](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.html) (en inglés) con Chrome en un móvil Android, o con Chrome o Edge en un ordenador con Windows o macOS, y pulsa «Read my own car». No emparejes el adaptador y elige «One that has never asked for pairing».

**Con obd2-mcp,** desde la v0.10.0, pero no en la extensión de Claude Desktop ni en el plugin de Claude Code:

1. Añade la biblioteca de Bluetooth, que no se instala con obd2-mcp. Ejecuta esto en tu clon del repositorio y reinicia después el servidor:
   - Windows y macOS: `npm install --no-save @stoprocent/noble`
   - Linux: `npm install --no-save @stoprocent/noble dbus-next`, los dos paquetes en un solo comando. Define además la variable de entorno `NOBLE_BINDINGS=dbus` en el mismo lugar que `OBD2MCP_CONNECTION` (en una terminal: `NOBLE_BINDINGS=dbus obd2-mcp --check --ble`).

   Cada `npm install` o `npm ci` posterior en el clon vuelve a quitar estos paquetes; repite entonces el comando. Si inicias el paquete publicado con `npx` o `npm exec`, no instales nada: añade `--package=@stoprocent/noble` a ese comando, junto al `--package` que ya tiene (en Linux también `--package=dbus-next`).
2. No emparejes el adaptador en los ajustes de Bluetooth y cierra las aplicaciones del móvil que lo usen.
3. Pídele a Claude que busque un adaptador Bluetooth LE (`find_adapter` con `include_ble`), o ejecuta `obd2-mcp --check --ble`.

La [guía completa](./adapters.md#bluetooth-le-only-adapters-experimental) (en inglés y japonés) tiene más detalles.

## Dónde se enchufa

El puerto OBD-II es un conector de 16 pines, normalmente **bajo el salpicadero, en el lado del conductor**, al alcance del volante; a veces está detrás de una pequeña tapa. El manual del propietario del coche indica el lugar exacto.

## Antes y después

- Aparca en un lugar seguro. Pon el **contacto** (el motor puede quedar apagado, o al ralentí al aire libre).
- No conduzcas con un cable o un adaptador que estorbe a los pedales.
- **Desenchufa el adaptador cuando termines.** Muchos adaptadores consumen corriente todo el tiempo y pueden descargar la batería si se dejan puestos durante días.

## Después, conectar

Con obd2-mcp v0.6.0 o posterior, pídele a Claude: *«Conéctate al adaptador de mi coche.»* Busca un adaptador USB o Bluetooth y se conecta después de preguntarte. Con un adaptador WiFi, conéctate primero a su red; Claude prueba entonces la dirección habitual o la que hayas leído en el manual. Si algo falla, Claude explica el siguiente paso, y la [guía rápida si la conexión falla](./troubleshooting.es.md) tiene los casos más habituales.

## Seguridad

- Por defecto el servidor solo lee. El borrado de códigos en un vehículo real está desactivado salvo que lo actives y lo confirmes expresamente.
- Que el adaptador se conecte no confirma que haya comunicación con el vehículo, ni que ese vehículo o adaptador sea compatible.
- No uses el asistente mientras conduces. Ante una avería que afecte a frenos, dirección, airbags o al sistema de alta tensión de un vehículo eléctrico, consulta a un profesional cualificado.

¿Todavía no tienes adaptador? Puedes [probar el diagnóstico sin coche](./try-mock.es.md) con datos simulados.
