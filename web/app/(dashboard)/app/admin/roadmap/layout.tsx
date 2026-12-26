import { notFound } from "next/navigation";
import { fetchDeploymentConfig } from "@/lib/deployment-config";

/** The roadmap moderation exists only in the cloud: on a self-hosted instance the API has no such route. */
export default async function AdminRoadmapLayout({ children }: { children: React.ReactNode }) {
  const config = await fetchDeploymentConfig();
  if (config.deploymentMode !== "cloud") notFound();
  return children;
}
