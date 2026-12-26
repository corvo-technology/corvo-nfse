import { redirect } from "next/navigation";
import { fetchDeploymentConfig } from "@/lib/deployment-config";

/** The roadmap is a cloud feature: a self-hosted instance has no such page, so go back to the dashboard. */
export default async function RoadmapLayout({ children }: { children: React.ReactNode }) {
  const config = await fetchDeploymentConfig();
  if (config.deploymentMode !== "cloud") redirect("/app");
  return children;
}
