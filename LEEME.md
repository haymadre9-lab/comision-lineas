# Comisión de Líneas EMB — app

Sube **todo el contenido de esta carpeta** a la raíz de un repo de GitHub y activa
Pages en Settings → Pages → Branch: main → / (root).

    index.html            la app
    app.js                padrón, convocatorias, actas, Excel
    sync.js               cifrado y sincronización
    vendor-xlsx.js        librería para leer y escribir Excel
    sw.js                 permite usarla sin cobertura
    manifest.webmanifest  datos para instalarla en el móvil
    icono-192.png
    icono-512.png

## Primera vez

1. En Supabase, editor de SQL, pega lo que te muestra la pestaña **Sincronizar** y ejecútalo.
2. Abre la app en el ordenador → Sincronizar → dirección del proyecto, clave anon y
   una contraseña tuya → Guardar y probar.
3. Carga tu Excel en **Excel y copias**.
4. Abre la app en el móvil, mete **los mismos tres datos** y la misma contraseña.
   Los datos bajan solos.

## Instalarla en el móvil

Ábrela en Chrome → menú → «Añadir a pantalla de inicio».

## La contraseña

No se guarda en ningún servidor ni viaja a ninguna parte. Si la pierdes, lo que está
subido no se puede recuperar: no hay nadie que pueda descifrarlo. Guarda una copia
`.json` de vez en cuando desde «Excel y copias».
