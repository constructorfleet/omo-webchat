import { lazy, Suspense, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { IconAlert, IconDownload } from "../../components/icons";
import { LoadingStatus } from "../../components/LoadingStatus";
import { useT } from "../../i18n";
import { MarkdownLink } from "../../lib/externalLink";
import { FileTypeIcon } from "./fileIcons";

// Monaco is large; load it only when a text file opens.
const ProjectFileEditor = lazy(async () => ({ default: (await import("./ProjectFileEditor")).ProjectFileEditor }));

export type FileView =
  | { readonly state: "loading" }
  | { readonly state: "text"; readonly language: string; readonly original: string; readonly draft: string }
  | { readonly state: "media"; readonly kind: "image" | "video" | "audio" }
  | { readonly state: "binary" }
  | { readonly state: "tooLarge" }
  | { readonly state: "error"; readonly message: string };

export interface OpenFile {
  readonly path: string;
  readonly name: string;
  readonly size: number;
  readonly view: FileView;
}

export interface FileViewerBodyProps {
  readonly file: OpenFile;
  readonly rawUrl: string;
  readonly modelPrefix: string;
  readonly readOnly: boolean;
  readonly preview: boolean;
  readonly onChange: (draft: string) => void;
  readonly onDownload: () => void;
}

export function FileViewerBody({ file, rawUrl, modelPrefix, readOnly, preview, onChange, onDownload }: FileViewerBodyProps) {
  const { t } = useT();
  const [mediaFailed, setMediaFailed] = useState(false);
  const { view } = file;
  const notice = (message: string) => (
    <div className="th-pfiles-notice">
      <FileTypeIcon name={file.name} size={32} />
      <p>{message}</p>
      <button type="button" className="th-btn th-btn--primary" onClick={onDownload}>
        <IconDownload size={13} />
        {t("files.download")}
      </button>
    </div>
  );

  switch (view.state) {
    case "loading":
      return <LoadingStatus className="th-pfiles-empty">{t("projectFiles.loading")}</LoadingStatus>;
    case "error":
      return (
        <div className="th-pfiles-notice">
          <span className="th-alert th-alert--error" role="alert">
            <IconAlert size={15} />
            <span>{view.message}</span>
          </span>
        </div>
      );
    case "binary":
      return notice(t("projectFiles.binary"));
    case "tooLarge":
      return notice(t("projectFiles.tooLarge"));
    case "media": {
      if (mediaFailed) return notice(t("projectFiles.mediaError"));
      if (view.kind === "image") {
        // <img> never runs SVG script; inlining the markup would.
        return (
          <div className="th-pfiles-media th-pfiles-media--image">
            <img src={rawUrl} alt={file.name} onError={() => setMediaFailed(true)} />
          </div>
        );
      }
      if (view.kind === "video") {
        return (
          <div className="th-pfiles-media">
            <video src={rawUrl} controls preload="metadata" aria-label={file.name} onError={() => setMediaFailed(true)} />
          </div>
        );
      }
      return (
        <div className="th-pfiles-media">
          <audio src={rawUrl} controls preload="metadata" aria-label={file.name} onError={() => setMediaFailed(true)} />
        </div>
      );
    }
    case "text":
      if (preview && (file.name.toLowerCase().endsWith(".md") || file.name.toLowerCase().endsWith(".markdown"))) {
        return <article className="th-pfiles-markdown"><ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: MarkdownLink }}>{view.draft}</ReactMarkdown></article>;
      }
      if (preview && (file.name.toLowerCase().endsWith(".html") || file.name.toLowerCase().endsWith(".htm"))) {
        return <iframe className="th-pfiles-html-preview" title={file.name} sandbox="" srcDoc={view.draft} />;
      }
      return (
        <div className="th-pfiles-editor" data-th-own-keys="">
          <Suspense fallback={<LoadingStatus className="th-pfiles-empty">{t("omoConfig.loadingEditor")}</LoadingStatus>}>
            <ProjectFileEditor
              modelPath={`${modelPrefix}${file.path.startsWith("/") ? "" : "/"}${file.path}`}
              language={view.language}
              value={view.draft}
              readOnly={readOnly}
              ariaLabel={file.name}
              onChange={onChange}
            />
          </Suspense>
        </div>
      );
  }
}
