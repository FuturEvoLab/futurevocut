import { useEffect, useRef, useState, type ReactNode } from "react";
import { saveLang, savedLang, startTranslation, stopTranslation, type Lang } from "./i18n";

/** FuturEvoCut's frame around the HyperFrames editor: our name, language switch, credit to HyperFrames. */
export function FecShell({ children }: { children: ReactNode }) {
  const mainRef = useRef<HTMLElement>(null);
  const [lang, setLang] = useState<Lang>(savedLang);

  useEffect(() => {
    const root = mainRef.current;
    if (!root) return;
    document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
    if (lang === "zh") startTranslation(root);
    else stopTranslation(root);
    return () => stopTranslation(root);
  }, [lang]);

  const toggle = () => {
    const next: Lang = lang === "zh" ? "en" : "zh";
    saveLang(next);
    setLang(next);
  };

  return (
    <div className="fec-root">
      <header className="fec-bar">
        <span className="fec-brand">
          <img src="/fec-favicon.svg" alt="" width={18} height={18} />
          FuturEvoCut
        </span>
        <span className="fec-tag">
          {lang === "zh" ? "开源剪映平替 · 人和 AI 一起剪" : "Open-source CapCut alternative · edit with AI"}
        </span>
        <span className="fec-spacer" />
        <button className="fec-lang" type="button" onClick={toggle} title="中文 / English">
          {lang === "zh" ? "English" : "中文"}
        </button>
        <a className="fec-credit" href="https://github.com/heygen-com/hyperframes" target="_blank" rel="noreferrer">
          {lang === "zh" ? "基于 HyperFrames 构建" : "Built on HyperFrames"}
        </a>
        <a className="fec-credit" href="https://github.com/FuturEvoLab/futurevocut" target="_blank" rel="noreferrer">
          GitHub
        </a>
      </header>
      <main className="fec-main" ref={mainRef}>
        {children}
      </main>
    </div>
  );
}
