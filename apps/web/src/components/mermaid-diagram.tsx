"use client";

import { useEffect, useId, useState } from "react";
import { useTheme } from "./providers";

export function MermaidDiagram({ code }: { code: string }) {
  const rawId = useId();
  const safeId = `rm-mermaid-${rawId.replace(/[^a-zA-Z0-9]/g, "")}`;
  const { theme } = useTheme();
  const [svg, setSvg] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void import("mermaid").then(async ({ default: mermaid }) => {
      try {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: theme === "dark" ? "dark" : "neutral",
        });
        const rendered = await mermaid.render(safeId, code);
        if (active) {
          setError(null);
          setSvg(rendered.svg);
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : "Could not render Mermaid diagram.");
        }
      }
    });
    return () => {
      active = false;
    };
  }, [code, safeId, theme]);

  if (error) {
    return (
      <div className="rounded-lg border p-3 text-xs" style={{ background: "var(--bg-elevated)" }}>
        <div className="mb-1 font-medium text-amber-600">Diagram source preview</div>
        <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[11px]">{code}</pre>
      </div>
    );
  }

  if (!svg) {
    return (
      <div className="rounded-lg border p-4 text-xs" style={{ color: "var(--text-muted)", background: "var(--bg-elevated)" }}>
        Rendering diagram…
      </div>
    );
  }

  return (
    <div
      className="overflow-x-auto rounded-lg border p-3 [&_svg]:max-w-full [&_svg]:w-full [&_svg]:h-auto"
      style={{ background: "var(--bg-surface)" }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
