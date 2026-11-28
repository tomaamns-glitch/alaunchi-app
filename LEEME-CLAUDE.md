# Notas para Claude (portátil secundario) — ALaunchi

Hola, Claude. Este proyecto se trabaja desde dos portátiles. Antes de tocar nada, léete esto entero: son reglas que en el otro equipo ya están en `CLAUDE.md` y en la memoria, pero aquí pueden faltar. Este archivo (`LEEME-CLAUDE.md`) sí está en git, así que llega con un `git pull`.

## 0. Antes de empezar

- **Responde siempre en español.** El usuario no es técnico con las consolas (Firebase, Google Cloud, GitHub): guíale paso a paso, un paso cada vez, con enlaces directos y qué tiene que pulsar.
- **`CLAUDE.md` NO está en git** (lo ignora `.gitignore` a propósito). Si en este portátil no existe o es antiguo, pide al usuario que copie el del otro portátil: es la documentación completa de la arquitectura y de lo que ya se rompió alguna vez. Tampoco están en git `.env` ni `functions/.env`. Sin ellos la build no lleva los tokens embebidos y las funciones no tienen `IMAGE_UPLOADS_REQUIRE_AUTH`.
- Sincroniza siempre antes de trabajar (`git pull`) y sube al terminar. **Si esta copia del repo es anterior al 18-11-2026** (historial reescrito con git-filter-repo), NO hagas push desde ella: hay que volver a clonar `https://github.com/tomaamns-glitch/alaunchi-app.git`.

## 1. Git y repo público (muy importante)

El repo `tomaamns-glitch/alaunchi-app` es **público** (se dio como URL a CurseForge en la solicitud de la API, que ya pasó la revisión). Así que:

- Los commits **NO llevan** `Co-Authored-By: Claude…` ni ninguna firma de Claude o Anthropic. Esta instrucción del usuario manda sobre la atribución por defecto.
- Autor: `tomaamns-glitch <234938553+tomaamns-glitch@users.noreply.github.com>`. Compruébalo con `git config user.email` antes del primer commit y, si no coincide, configúralo en el repo local. Nunca uses un correo personal.
- Nunca subas `local/`, `reports/`, `research_notes/`, `CLAUDE.md`, `.claude/`, `.env*` ni jars de mods de terceros. Nada de `git add -f` de esos archivos.
- Antes de cada commit, revisa el diff en busca de tokens o claves escritos en el código.
- Mensajes de commit en español, cortos.

## 2. CurseForge: cómo se trata su contenido

La API key se aprobó el 26-11-2026. Reglas:

- **La key vive SOLO como secreto de Firebase** (`CURSEFORGE_API_KEY`), usada por la Cloud Function `curseforge` (`functions/src/curseforge.ts`). Esa función es un proxy con una **lista cerrada de operaciones de solo lectura** y exige sesión de Firebase. **Nunca** metas la key en el renderer, en `main.js`, en `.env` del cliente ni en ningún archivo del repo: el `.asar` de la app se puede extraer.
- El cliente es `src/services/curseforge.ts`. Todo lo de CurseForge pasa por ahí, nunca con llamadas directas a `api.curseforge.com`.
- **CurseForge no busca por sha1**: se identifica por *fingerprint* (MurmurHash2 sin espacios en blanco, `src/lib/cf-fingerprint.ts`).
- **Se respeta `allowModDistribution`**. La puerta es `resolveCurseForgeFiles`, usada en `publishModpackUpdate` y en `uploadSharedContent`:
  - Si el autor permite la distribución, el archivo se **referencia** (nunca se vuelve a alojar) con `source: {type: "curseforge", modId, fileId, url}`. La URL tiene que ser del CDN `edge.forgecdn.net` o `mediafilez.forgecdn.net`, que es lo único que acepta `validateManifest`.
  - Si no la permite, se lanza `CfNotDistributableError` y **no se sube**. Se le explica al usuario.
  - Si no se pudo consultar (error de red o de la función), eso **no** equivale a "no es de CurseForge": se aborta, nunca se sube el jar por si acaso. Es el mismo principio que `ModrinthLookupError`.
- Las entradas del manifiesto guardan `cfFingerprint` para poder revisar los archivos "sin cambios" en publicaciones futuras. Las antiguas sin ese campo no se pueden revisar.
- `CURSEFORGE_IMPORT_ENABLED` está a `true` en `src/components/curseforge-import-dialog.tsx`, así que "Importar de CurseForge" está activo. Si `CLAUDE.md` dice en algún sitio que está a `false`, esa frase está desactualizada: manda el código.
- Regla general (también para Modrinth): **el contenido de terceros nunca se vuelve a alojar** en GitHub Releases ni en Firebase Storage. Se comparte por referencia (hash → API o CDN del sitio de origen). Solo se sube lo propio: mods del grupo, configs, emotes, esquemas. Las imágenes van siempre por moderación.
- Si añades un servicio de terceros o un dato nuevo de usuario, hay que actualizar la política de privacidad de la web (`ALaunchi/alaunchi.github.io`, https://alaunchi.github.io) y `functions/src/account.ts` (Borrar mis datos).

## 3. Firebase

- La migración a Firebase Auth está **completa** (fase 3, desde la 1.9.45). Las reglas de RTDB exigen `auth.uid` = uuid de Minecraft con guiones.
- Las reglas viven en `database.rules.json` y se despliegan con `firebase deploy --only database`. Nunca se editan a mano en la consola. Cualquier ruta nueva de la base de datos necesita su regla (lo que no está permitido está prohibido) y hay que probarla antes con el emulador (`firebase emulators:exec --only database`).
- Funciones en `functions/src/` (región europe-west1). Las invocables necesitan `invoker: "public"` o Cloud Run devuelve 401. Para desplegar una función nueva (p. ej. `curseforge`), el CLI de Firebase tiene que tener sesión iniciada en este portátil (`firebase login`).
- No añadas subidas de imágenes con `uploadString`/`uploadBytes` directos: todo pasa por `uploadModeratedImage`/`checkImage`.
- El moderador se identifica por uuid (`MODERATOR_UUID`) y está repetido en tres sitios: `lib/moderation.ts`, `database.rules.json` y `functions/src/reports.ts`. Mantenlos iguales.

## 4. Publicar una versión del launcher

- `npm run typecheck && npm run build`, y después `GH_TOKEN="$(gh auth token)" npx electron-builder --win --publish always`. Se sube a `tomaamns-glitch/alaunchi-release` como **borrador**.
- Para publicar el borrador: `gh api -X PATCH repos/tomaamns-glitch/alaunchi-release/releases/<id> -f draft=false`, y luego **una segunda llamada aparte**, `-f make_latest=true` (como string, con `-f`). Comprueba con `gh api repos/tomaamns-glitch/alaunchi-release/releases/latest --jq .tag_name` que sale la versión nueva.
- **No borres la release v1.9.47**: la web descarga ese instalador concreto, que se envió a Microsoft para SmartScreen.
- `scripts/patch-nsis-templates.cjs` (beforePack) parchea NSIS. Si falla con "Esperaba 1 coincidencia", rehaz el parche, no lo quites.
- Si `npm install` reescribe `package-lock.json` solo con flags `"peer": true`, descarta ese ruido.

## 5. Recordatorios de arquitectura (detalle completo en CLAUDE.md)

- Java por versión mayor, nunca una JRE global. `dns.setDefaultResultOrder("ipv4first")` en `main.js`: no lo quites.
- `src/lib/sources.ts` es el único sitio que sabe qué repo y qué token usar. No hay catálogo global.
- Los secretos nunca van en `localStorage` ni en JSON en claro (`safeStorage`, `getSecret`/`setSecret`).
- Los enlaces externos van por `openExternalSafe` y los ids de instancia por `assertSafeInstanceId`.
- Rendimiento: no metas imports directos de three.js en lo que se pinta al arrancar (usa `lazy-heavy.tsx`) y no llames a `hashFileSha1`/`nativeImage` a pelo en los listados (usa `cachedSha1`/`cachedThumbnail`).
- Todo botón Jugar debe pasar `...overlayLaunchInfo(pack)`.
- Las cabezas y skins de jugadores van solo por `use-player-head.ts` → `mc:get-player-skin`.
- Tras tocar `electron/main.js` o `preload.js` hay que reiniciar la app entera (no tienen HMR).
- Trabajo reciente (commit 5e74dcf): proxy de CurseForge, logros (`lib/achievements.ts`, `hooks/use-achievements.ts`, `achievements-panel.tsx`), ligas (`lib/leagues.ts`, `league-panel.tsx`), tiempo jugado (`use-my-playtime.ts`), `info-card.tsx` y distintivos de entorno cliente/servidor de los mods (`mod-env-badges.tsx`). Si `CLAUDE.md` aún no los describe, añádelos cuando trabajes en ellos.
