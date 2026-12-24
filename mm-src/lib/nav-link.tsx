// next/link for Marketing Manager: same component, with its own paths mapped under /marketing-manager.
import NextLink from "next/link";
import type { ComponentProps } from "react";
import { mmHref } from "./base";

type Props = ComponentProps<typeof NextLink>;

export default function Link({ href, ...rest }: Props) {
  const mapped = typeof href === "string" ? mmHref(href) : href && typeof href === "object" && href.pathname ? { ...href, pathname: mmHref(href.pathname) } : href;
  return <NextLink href={mapped} {...rest} />;
}
