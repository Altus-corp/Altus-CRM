import { Tracker } from "@mm/components/tracker";
import { HomeExtras } from "@mm/components/home";
import { OverviewBoard } from "@mm/components/overview-home";

export default function Page() {
  return <>
    <OverviewBoard />
    <HomeExtras />
    <Tracker page="overview" bare />
  </>;
}
