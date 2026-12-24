import { AlertDetail } from "../../../components/alert-detail.tsx";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { const { id } = await params; return <AlertDetail id={id} />; }
