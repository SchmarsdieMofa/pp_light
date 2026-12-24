"use client";

import { useEffect } from "react";
import { MessagePage } from "@/components/shell/message-page";
import { Button } from "@/components/ui/button";

export default function ErrorPage({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <MessagePage
      title="Das hat nicht geklappt"
      text={`Beim Laden ist ein Fehler aufgetreten. Versuche es noch einmal.${error.digest ? ` Fehlernummer für das Server-Log: ${error.digest}` : ""}`}
    >
      <Button onClick={() => retry()}>Erneut versuchen</Button>
    </MessagePage>
  );
}
