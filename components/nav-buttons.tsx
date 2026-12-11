"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ChevronLeft, ChevronRight, Home } from "lucide-react"; // Added Home

export function NavButtons() {
  const router = useRouter();

  return (
    <div className="fixed top-6 left-6 flex gap-2 z-50">
      <Button 
        variant="outline" 
        size="icon" 
        className="bg-surface/80 backdrop-blur-sm shadow-sm"
        onClick={() => router.back()}
        title="Go Back"
      >
        <ChevronLeft className="w-4 h-4" />
      </Button>

      {/* NEW: Home Button */}
      <Button 
        variant="outline" 
        size="icon" 
        className="bg-surface/80 backdrop-blur-sm shadow-sm"
        onClick={() => router.push("/")}
        title="Home"
      >
        <Home className="w-4 h-4" />
      </Button>

      <Button 
        variant="outline" 
        size="icon" 
        className="bg-surface/80 backdrop-blur-sm shadow-sm"
        onClick={() => router.forward()}
        title="Go Forward"
      >
        <ChevronRight className="w-4 h-4" />
      </Button>
    </div>
  );
}