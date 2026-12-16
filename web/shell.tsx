import { useEffect, useRef, useState, type ReactNode } from "react";
import { saveLang, savedLang, startTranslation, stopTranslation, type Lang } from "./i18n";
import { Deck } from "./toolbar";

const MODE_KEY = "fec-mode";

/** FuturEvoCut's frame around the HyperFrames editor: the deck on top, the editor below. */
export function FecShell({ children }: { children: ReactNode }) {
  const mainRef = useRef<HTMLElement>(null);
  const [lang, setLang] = useState<Lang>(savedLang);
  const [simple, setSimple] = useState(() => localStorage.getItem(MODE_KEY) !== "pro");

  useEffect(() => {
    const root = mainRef.current;
    if (!root) return;
    document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
    if (lang === "zh") startTranslation(root);
    else stopTranslation(root);
    return () => stopTranslation(root);
  }, [lang]);

  const changeLang = (next: Lang) => {
    saveLang(next);
    setLang(next);
  };

  const changeMode = (nextSimple: boolean) => {
    localStorage.setItem(MODE_KEY, nextSimple ? "simple" : "pro");
    setSimple(nextSimple);
  };

  return (
    <div className={`fec-root ${simple ? "fec-simple" : "fec-pro"}`}>
      <Deck lang={lang} onLang={changeLang} simple={simple} onMode={changeMode} />
      <main className="fec-main" ref={mainRef}>
        {children}
      </main>
    </div>
  );
}
