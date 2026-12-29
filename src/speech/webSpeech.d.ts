// Tipos mínimos de la Web Speech API (bloque 183) que no trae lib.dom: el objeto SpeechRecognition y su constructor
// (en Chrome y Safari todavía con prefijo `webkit`). Los eventos (SpeechRecognitionEvent, …ErrorEvent, los resultados)
// sí vienen en lib.dom y se usan tal cual. Sin paquetes.

interface FacturoSpeechRecognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((ev: SpeechRecognitionEvent) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEvent) => void) | null;
  onend: ((ev: Event) => void) | null;
  onstart: ((ev: Event) => void) | null;
}

interface FacturoSpeechRecognitionConstructor {
  new (): FacturoSpeechRecognition;
}

interface Window {
  SpeechRecognition?: FacturoSpeechRecognitionConstructor;
  webkitSpeechRecognition?: FacturoSpeechRecognitionConstructor;
}
