import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import RoadmapJourney from "@/components/RoadmapJourney";

/**
 * Roadmap — the public, first-principles vision of OathLock.
 * A calm, scroll-animated phase map that flows into the OathLock mark.
 */
export const metadata = {
  title: "Roadmap — OathLock",
  description:
    "The first-principles path from a broken chain of custody to proof-before-payment for autonomous agents.",
};

export default function RoadmapPage() {
  return (
    <>
      <Nav />
      <main className="overflow-x-clip">
        <RoadmapJourney />
      </main>
      <Footer />
    </>
  );
}
