/**
 * Parchea llama-cpp-capacitor tras instalarlo (postinstall).
 *
 * El paquete npm trae un .so precompilado con -DANDROID_STL=c++_shared:
 * depende de libc++_shared.so, que no se empaqueta, y eso hacía que la app
 * muriera al arrancar (dlopen failed). Además redirige la salida de CMake
 * a jniLibs, lo que compite con el empaquetado de AGP.
 *
 * Este parche:
 *  1. borra el .so precompilado roto,
 *  2. quita el LIBRARY_OUTPUT_DIRECTORY del CMakeLists para que AGP
 *     empaquete la salida de CMake (que usa c++_shared->c++_static por
 *     defecto, autónoma) desde sus propios intermediates,
 *  3. hace tolerante el acceso a chatTemplates, que Android no devuelve
 *     (sin eso, completion() lanzaba TypeError y la IA nunca se usaba),
 *  4. en jni.cpp: sanea el UTF-8 de string_to_jstring (NewStringUTF
 *     abortaba la app con SIGABRT si el modelo emitía bytes inválidos),
 *  5. en jni.cpp: reconoce el EOS de Qwen (151643/151645), antes solo
 *     existía el 2 de LLaMA y la generación se gastaba entera en n_predict,
 *  6. en jni.cpp: formatea el chat por la ruta jinja con thinking
 *     desactivado. El modo no-jinja usa un formato genérico que Qwen3 no
 *     entiende (repite el prompt, no responde, deja cierres  sueltos).
 * Idempotente: si ya está aplicado, no hace nada.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const RAIZ = fileURLToPath(new URL('../node_modules/llama-cpp-capacitor/', import.meta.url))

function listar(tareas) {
  for (const t of tareas) console.log(`[patch-llama-cpp] ${t}`)
}

if (!existsSync(RAIZ)) {
  console.log('[patch-llama-cpp] plugin no instalado, nada que hacer')
  process.exit(0)
}

const tareas = []

// 1) .so precompilado roto
const so = `${RAIZ}android/src/main/jniLibs/arm64-v8a/libllama-cpp-arm64.so`
if (existsSync(so)) {
  rmSync(so, { force: true })
  tareas.push('borrado libllama-cpp-arm64.so precompilado (dependía de libc++_shared)')
}

// 2) salida de CMake → fuera de jniLibs
const cmake = `${RAIZ}android/src/main/CMakeLists.txt`
if (existsSync(cmake)) {
  const original = readFileSync(cmake, 'utf8')
  const limpio = original
    .split(/\r?\n/)
    .filter((l) => !l.includes('LIBRARY_OUTPUT_DIRECTORY'))
    .join('\n')
  if (limpio !== original) {
    writeFileSync(cmake, limpio)
    tareas.push('CMakeLists: salida de librería ahora la controla AGP')
  }
}

// 3) chatTemplates: en Android initContext devuelve `model` como string
//    (HashMap.toString) y sin chatTemplates, así que isJinjaSupported()
//    reventaba con TypeError y TODA llamada a completion() caía a reglas.
//    Lo hacemos tolerante: si no hay info de plantilla, se usa la nativa.
const parchesJs = [
  [
    'return !!this.model.chatTemplates.llamaChat;',
    'return !!(this.model.chatTemplates && this.model.chatTemplates.llamaChat);',
  ],
  ['const { minja } = this.model.chatTemplates;', 'const { minja } = this.model.chatTemplates || {};'],
]
for (const rel of ['dist/esm/index.js', 'dist/plugin.js', 'dist/plugin.cjs.js']) {
  const ruta = `${RAIZ}${rel}`
  if (!existsSync(ruta)) continue
  const original = readFileSync(ruta, 'utf8')
  const parcheado = parchesJs.reduce((txt, [a, b]) => txt.split(a).join(b), original)
  if (parcheado !== original) {
    writeFileSync(ruta, parcheado)
    tareas.push(`${rel}: chatTemplates tolerante (Android no lo envía)`)
  }
}

// 4) jni.cpp: NewStringUTF exige UTF-8 MODIFICADO válido y aborta el proceso
//    (SIGABRT) con bytes inválidos del modelo. Se reemplaza la función por un
//    decodificador UTF-8→UTF-16 con reemplazo U+FFFD + NewString, que no valida.
const jni = `${RAIZ}android/src/main/jni.cpp`
if (existsSync(jni)) {
  const original = readFileSync(jni, 'utf8')
  let parcheado = original

  const vieja = `jstring string_to_jstring(JNIEnv* env, const std::string& str) {
    return env->NewStringUTF(str.c_str());
}`
  const nueva = `jstring string_to_jstring(JNIEnv* env, const std::string& str) {
    // BAKEDVIS: NewStringUTF aborta (SIGABRT) con UTF-8 inválido emitido por
    // el modelo. Decodificamos a UTF-16 con reemplazo U+FFFD y usamos NewString.
    static const jchar vacio[1] = {0};
    std::vector<jchar> u16;
    u16.reserve(str.size());
    const unsigned char* p = reinterpret_cast<const unsigned char*>(str.data());
    const unsigned char* fin = p + str.size();
    auto poner = [&u16](unsigned int cp) {
        if (cp <= 0xFFFF) {
            u16.push_back((jchar)cp);
        } else {
            cp -= 0x10000;
            u16.push_back((jchar)(0xD800 + (cp >> 10)));
            u16.push_back((jchar)(0xDC00 + (cp & 0x3FF)));
        }
    };
    while (p < fin) {
        const unsigned char c = *p;
        unsigned int cp = 0xFFFD;
        size_t n = 1;
        if (c < 0x80) {
            cp = c;
        } else if (c >= 0xC2 && c <= 0xDF && p + 1 < fin && (p[1] & 0xC0) == 0x80) {
            cp = ((unsigned int)(c & 0x1F) << 6) | (p[1] & 0x3F);
            n = 2;
        } else if (c >= 0xE0 && c <= 0xEF && p + 2 < fin && (p[1] & 0xC0) == 0x80 && (p[2] & 0xC0) == 0x80) {
            cp = ((unsigned int)(c & 0x0F) << 12) | ((unsigned int)(p[1] & 0x3F) << 6) | (p[2] & 0x3F);
            n = 3;
            if (cp < 0x800 || (cp >= 0xD800 && cp <= 0xDFFF)) cp = 0xFFFD;
        } else if (c >= 0xF0 && c <= 0xF4 && p + 3 < fin && (p[1] & 0xC0) == 0x80 && (p[2] & 0xC0) == 0x80 && (p[3] & 0xC0) == 0x80) {
            cp = ((unsigned int)(c & 0x07) << 18) | ((unsigned int)(p[1] & 0x3F) << 12) | ((unsigned int)(p[2] & 0x3F) << 6) | (p[3] & 0x3F);
            n = 4;
            if (cp < 0x10000 || cp > 0x10FFFF) cp = 0xFFFD;
        }
        poner(cp);
        p += n;
    }
    if (u16.empty()) return env->NewString(vacio, 0);
    return env->NewString(u16.data(), (jsize)u16.size());
}`
  if (parcheado.includes(vieja)) {
    parcheado = parcheado.split(vieja).join(nueva)
    tareas.push('jni.cpp: string_to_jstring sanea UTF-8 (adiós al SIGABRT)')
  }

  // 5) EOS: solo se cortaba con tok==2 (LLaMA). Qwen usa 151643/151645.
  const eosViejo = 'if (token_output.tok == 2) { // Most models use 2 as EOS token'
  const eosNuevo = 'if (token_output.tok == 2 || token_output.tok == 151643 || token_output.tok == 151645) { // 2=LLaMA, 151643/151645=Qwen2.5/3'
  if (parcheado.includes(eosViejo)) {
    parcheado = parcheado.split(eosViejo).join(eosNuevo)
    tareas.push('jni.cpp: EOS de Qwen 151643/151645 reconocido')
  }

  // 6) Formato de chat: ruta jinja con thinking desactivado. El modo
  // no-jinja (getFormattedChat) usa un formato genérico que Qwen3 no
  // entiende: repite el prompt y no responde. Los params del JS nunca
  // llegan al nativo, así que se fija aquí.
  const fmtViejo = 'std::string result = context->getFormattedChat(messages_str, template_str);'
  const fmtNuevo = `std::string result = context->getFormattedChatWithJinja(
            messages_str, template_str, "", "", false, "", false, true, "", {}).prompt; // BAKEDVIS: jinja + no-think`
  if (parcheado.includes(fmtViejo)) {
    parcheado = parcheado.split(fmtViejo).join(fmtNuevo)
    tareas.push('jni.cpp: chat por ruta jinja con thinking desactivado')
  }

  if (parcheado !== original) writeFileSync(jni, parcheado)
}

// 7) aviso si falta la compilación nativa (el .so se genera en el build)
const gradle = `${RAIZ}android/build.gradle`
if (existsSync(gradle) && !readFileSync(gradle, 'utf8').includes('externalNativeBuild')) {
  tareas.push('AVISO: falta externalNativeBuild en build.gradle; reinstala llama-cpp-capacitor')
}

if (tareas.length === 0) console.log('[patch-llama-cpp] ya parcheado')
else listar(tareas)
