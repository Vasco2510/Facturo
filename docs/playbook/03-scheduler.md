# 3. Scheduler

El scheduler es una sesión de Claude Code que revisa el BACKLOG cada 10 minutos y lanza un agente en segundo plano por
bloque. Mientras la ventana esté abierta, el trabajo avanza solo. El texto exacto está en
[`docs/GUIA.md`](../GUIA.md) § 4.

## El ciclo
```
cada 10 min:
  ¿pasó la hora de término?            → detener
  ¿hay un bloque [en curso] con agente vivo? → no hacer nada
  ¿hay un [en curso] de más de 50 min sin avance? → retomarlo (la sesión anterior se cortó)
  si no: marcar el primer [todo] como [en curso desde …] y lanzar UN agente que haga SOLO ese bloque
  ¿no quedan [todo]?                   → detener
```

## Por qué así
- **Un bloque por agente.** Cada agente empieza con el contexto limpio y lee el repo. Un agente que hace diez bloques
  seguidos acumula contexto, se vuelve más lento y caro, y mezcla los commits.
- **Revisión cada 10 minutos** en vez de esperar al agente: si el agente se cuelga, el siguiente tick lo detecta (50 min
  sin avance) y la noche no se pierde.
- **El estado vive en BACKLOG.md**, no en la sesión: si se cierra la ventana, otro scheduler, otra cuenta o Codex
  retoman exactamente donde quedó.
- **Hora de término:** para no gastar la cuota de uso de la cuenta en horas en que nadie revisa.

## Lo que aprendimos
- Las pruebas completas (vitest con ~1700 pruebas, Playwright en 4 proyectos) se corren al cerrar el bloque, no en cada
  cambio. Mientras se trabaja: solo las pruebas del archivo tocado.
- Con la máquina cargada, las pruebas de tiempo (e2e de rendimiento, lector de códigos) se vuelven inestables. Mide
  siempre antes y después bajo la misma carga y no confundas ruido con regresión.
- Lo intermitente se arregla en el origen; un reintento no es un arreglo. CI tiene 1 reintento solo para que salga marcado
  «flaky» en el informe.
- Los cambios del propio CI se prueban en una rama `ci-*` y después se pasan como un solo commit del bloque.
- El dueño puede escribir en cualquier momento; su pedido entra como bloque y el scheduler sigue.
