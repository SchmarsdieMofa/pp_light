import Link from "next/link";
import { MessagePage } from "@/components/shell/message-page";
import { buttonVariants } from "@/components/ui/button";

/** Also for things that exist but are not visible to this person – the text must not tell the difference. */
export default function NotFound() {
  return (
    <MessagePage title="Seite nicht gefunden" text="Die Adresse stimmt nicht, der Eintrag wurde gelöscht oder du hast keinen Zugriff darauf.">
      <Link href="/" className={buttonVariants()}>Zur Startseite</Link>
      <Link href="/projects" className={buttonVariants({ variant: "outline" })}>Projekte ansehen</Link>
    </MessagePage>
  );
}
