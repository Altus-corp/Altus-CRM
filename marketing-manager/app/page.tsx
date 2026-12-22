import { Tracker } from "../components/tracker.tsx";
import { HomeExtras } from "../components/home.tsx";
import { OverviewBoard } from "../components/overview-home.tsx";

export default function Page() {
  return <>
    <OverviewBoard />
    <HomeExtras />
    <Tracker page="overview" bare />
  </>;
}
