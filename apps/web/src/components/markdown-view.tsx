"use client";

import { memo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeSanitize from "rehype-sanitize";
import type { CitationItem } from "@relaymesh/shared/browser";
import { PanelRightOpen } from "lucide-react";

export const MarkdownView = memo(function MarkdownView({
  content,
  citations = [],
  onSelectCitation,
  onOpenArtifact,
  streaming = false,
}: {
  content: string;
  citations?: CitationItem[];
  onSelectCitation?: (citation: CitationItem) => void;
  onOpenArtifact?: (kind: "code" | "html" | "svg" | "mermaid" | "markdown", language: string, code: string) => void;
  streaming?: boolean;
}) {
  // Replace inline [1] markers with safe clickable citation tokens after markdown sanitization
  const hasCitations = citations.length > 0 && onSelectCitation;

  return (
    <div className="rm-prose">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize]}
        components={{
          pre({ children }) {
            return <div className="relative group my-2">{children}</div>;
          },
          code({ className, children, ...props }) {
            const match = /language-([a-zA-Z0-9_+-]+)/.exec(className ?? "");
            const rawCode = String(children).replace(/\n$/, "");
            const isBlock = Boolean(match) || rawCode.includes("\n");

            if (!isBlock) {
              return (
                <code className={className} {...props}>
                  {children}
                </code>
              );
            }

            const lang = (match?.[1] ?? "text").toLowerCase();
            const kind =
              lang === "mermaid"
                ? "mermaid"
                : lang === "html" || lang === "htm"
                  ? "html"
                  : lang === "svg"
                    ? "svg"
                    : lang === "md" || lang === "markdown"
                      ? "markdown"
                      : "code";

            return (
              <div className="overflow-hidden rounded-lg border border-slate-800/40 bg-slate-950 text-slate-100">
                <div className="flex items-center justify-between border-b border-slate-800 px-3 py-1.5 text-[11px] text-slate-400">
                  <span className="font-mono uppercase tracking-wider">{lang}</span>
                  {onOpenArtifact && (
                    <button
                      type="button"
                      onClick={() => onOpenArtifact(kind, lang, rawCode)}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-teal-300 hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <PanelRightOpen className="h-3 w-3" />
                      Open in Canvas
                    </button>
                  )}
                </div>
                <pre className="!m-0 !rounded-none !bg-transparent p-3 text-xs leading-relaxed">
                  <code className={className}>{rawCode}</code>
                </pre>
              </div>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>

      {streaming && <span className="rm-cursor" aria-label="Streaming" />}

      {hasCitations && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {citations.map((c) => (
            <button
              key={c.chunkId + c.index}
              type="button"
              onClick={() => onSelectCitation?.(c)}
              className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors hover:opacity-90 cursor-pointer"
              style={{
                background: "var(--accent-soft)",
                borderColor: "var(--accent-border)",
                color: "var(--accent)",
              }}
              title={`${c.resourceTitle} (${c.filename})`}
            >
              <span className="font-mono">[{c.index}]</span>
              <span className="max-w-[160px] truncate">{c.filename}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
});
