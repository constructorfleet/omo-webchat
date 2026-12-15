import type { AnchorHTMLAttributes } from "react";

/** True when `href` resolves to a different origin than the app (http(s), mailto, etc.). */
export function isExternalHref(href: string | undefined): boolean {
  if (href === undefined || href === "") return false;
  try {
    return new URL(href, window.location.origin).origin !== window.location.origin;
  } catch {
    return false;
  }
}

type MarkdownLinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & { readonly node?: unknown };

/** ReactMarkdown `a` component: external links open in a new tab, in-app links are untouched. */
export function MarkdownLink({ node: _node, children, ...props }: MarkdownLinkProps) {
  const external = isExternalHref(props.href);
  return (
    <a {...props} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
      {children}
    </a>
  );
}
