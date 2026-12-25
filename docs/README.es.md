# obd2-mcp en español (índice de las guías rápidas)

[English](../README.md) | [日本語](../README.ja.md) | **Español**

obd2-mcp es un servidor MCP que permite a un asistente de IA leer datos OBD-II de un coche mediante un adaptador ELM327. Por defecto solo lee, y puedes probarlo con un vehículo simulado, sin coche ni adaptador. Todavía no se ha verificado en un vehículo real.

La documentación completa está en [inglés](../README.md) y [japonés](../README.ja.md). En español solo existen estas cuatro guías rápidas:

| Guía | Para qué sirve |
| --- | --- |
| [Probar el diagnóstico sin coche](./try-mock.es.md) | Ejecutar la demo con el vehículo simulado, configurar Claude Desktop o Claude Code y hacer las primeras preguntas. También explica cómo comparar dos informes y cómo practicar una nota para el taller. Empieza por aquí. |
| [Elegir y conectar un adaptador OBD-II](./adapters.es.md) | Qué tipos de adaptador pueden funcionar en un ordenador y cómo indicar la conexión. |
| [Si la conexión falla](./troubleshooting.es.md) | Los fallos de conexión más habituales y el siguiente paso para cada uno. |
| [Revisar un coche de segunda mano](./used-car-check.es.md) | Qué puede mostrar una lectura OBD-II al ver un coche usado, y sus límites. |

Para saber cómo razonar a partir de un código o un síntoma (qué comprobar antes de comprar piezas y cuándo acudir a un profesional), consulta [automotive-ai-skills en español](https://github.com/shoka-jp/automotive-ai-skills/blob/main/docs/README.es.md), la colección de guías para asistentes de IA que acompaña a este servidor.

¿Estás comparando servidores MCP para OBD-II? La página [Choosing an OBD-II MCP server](./alternatives.md) (solo en inglés y japonés) explica en qué casos encaja obd2-mcp (sin Python, instalación con un solo archivo, vehículo simulado y solo lectura por defecto) y en cuáles puede convenirte más otro proyecto, por ejemplo si tu adaptador solo usa Bluetooth LE o si necesitas datos UDS o específicos del fabricante. Lo que dice sobre otros proyectos procede de sus propios README y descripciones; este proyecto no los ha ejecutado, así que comprueba el estado actual de cada uno.

## ¿Lo has probado con un coche real?

La lista de [configuraciones comunicadas por usuarios](./compatibility.es.md) todavía está vacía: el proyecto no ha verificado ninguna combinación de adaptador y vehículo, y las pruebas con el vehículo simulado no demuestran que un adaptador o un coche real funcionen. Si lo pruebas, envía un [informe de configuración real](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml); puedes escribirlo en español, y un resultado parcial o un fallo es tan útil como un éxito. Haz la prueba con el vehículo aparcado en un lugar seguro, usa solo herramientas de lectura (no borres códigos para el informe) y elimina el VIN o número de chasis, la matrícula y los datos personales antes de publicarlo.

## Antes de usarlo

- Las traducciones no han sido revisadas por un hablante nativo; si algo no está claro, la versión en inglés es la referencia.
- Los nombres de las herramientas, sus resultados y los mensajes de error aparecen en inglés (o en japonés con `--lang ja`). Puedes pedirle a tu asistente que te responda en español.
- Los resultados son observaciones, no un diagnóstico. Una lectura sin códigos de avería no significa que el coche esté en buen estado.
- Trabaja con el vehículo aparcado en un lugar seguro y no uses el ordenador mientras conduces. Ante un problema de frenos, dirección, airbag o alta tensión en un vehículo eléctrico o híbrido, consulta a un profesional cualificado.

¿Has encontrado un error en la traducción o tienes una pregunta? Puedes abrir un [issue](https://github.com/shoka-jp/obd2-mcp/issues) en español.
