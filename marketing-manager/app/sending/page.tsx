import { SendingPage } from "../../components/sending.tsx";

export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  return <SendingPage tab={tab} />;
}
