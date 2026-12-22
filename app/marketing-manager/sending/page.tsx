import { SendingPage } from "@mm/components/sending";

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  return <SendingPage tab={tab} />;
}
