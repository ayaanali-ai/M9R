import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import ArenaClient from "./ArenaClient";

export default function ArenaPage() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <ArenaClient />
      <Footer />
    </div>
  );
}
