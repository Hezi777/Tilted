import LiveGameScreen from "./LiveGameScreen";

export default async function GamePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ invite?: string | string[] }>;
}) {
  const { id } = await params;
  // `?invite=1` is how game creation hands over: the share dialog opens straight away.
  // Read from the page's own prop rather than `useSearchParams` in the screen, so the
  // screen needs no Suspense boundary to stay out of the static shell.
  const { invite } = await searchParams;
  return <LiveGameScreen gameId={id} openInvite={invite === "1"} />;
}
