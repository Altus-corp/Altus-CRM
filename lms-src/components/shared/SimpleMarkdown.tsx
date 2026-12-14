import { Fragment, type ReactNode } from "react";

/**
 * A deliberately small Markdown subset for Admin-written text (help page): headings (#, ##),
 * bullet lists (-), paragraphs, **bold** and [links](/path or https://…). React escapes all
 * text, and only relative or https links are made clickable, so no HTML can be injected.
 */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) out.push(<b key={i++}>{m[1]}</b>);
    else if (m[2] && m[3]) {
      const href = m[3];
      const safe = (href.startsWith("/") && !href.startsWith("//")) || href.startsWith("https://");
      out.push(
        safe ? (
          <a
            key={i++}
            href={href}
            className="text-brand underline"
            {...(href.startsWith("https://")
              ? { target: "_blank", rel: "noopener noreferrer" }
              : {})}
          >
            {m[2]}
          </a>
        ) : (
          <Fragment key={i++}>{m[2]}</Fragment>
        ),
      );
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function SimpleMarkdown({ source }: { source: string }) {
  const blocks: ReactNode[] = [];
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  let list: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) {
      blocks.push(
        <p key={blocks.length} className="text-body text-ink-2">
          {inline(para.join(" "))}
        </p>,
      );
      para = [];
    }
    if (list.length) {
      blocks.push(
        <ul key={blocks.length} className="list-disc space-y-1 pl-5 text-body text-ink-2">
          {list.map((item, j) => (
            <li key={j}>{inline(item)}</li>
          ))}
        </ul>,
      );
      list = [];
    }
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      flush();
    } else if (line.startsWith("## ")) {
      flush();
      blocks.push(
        <h3 key={blocks.length} className="mt-2 text-heading font-bold text-ink">
          {inline(line.slice(3))}
        </h3>,
      );
    } else if (line.startsWith("# ")) {
      flush();
      blocks.push(
        <h2 key={blocks.length} className="mt-2 text-title font-bold text-ink">
          {inline(line.slice(2))}
        </h2>,
      );
    } else if (line.startsWith("- ") || line.startsWith("* ")) {
      if (para.length) flush();
      list.push(line.slice(2));
    } else {
      if (list.length) flush();
      para.push(line);
    }
  }
  flush();
  return <div className="flex flex-col gap-2">{blocks}</div>;
}
