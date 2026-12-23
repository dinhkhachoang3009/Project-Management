import type { Project } from "@/types";
import { NoDataFound } from "@/components/no-data-found";
import { ProjectCard } from "@/components/project/projetc-card";

interface ProjectListProps {
  workspaceId: string;
  projects: Project[];
  onCreateProject: () => void;
  /** R2 (Permission Model v2 Phase 2): create project is admin/owner-only. */
  canCreateProject: boolean;
}

const getProjectProgress = (project: Project) => {
  if (!project.tasks || project.tasks.length === 0) return 0;
  const completedTasks = project.tasks.filter(
    (task) => task.status === "Done"
  ).length;
  return Math.round((completedTasks / project.tasks.length) * 100);
};

export const ProjectList = ({
  workspaceId,
  projects,
  onCreateProject,
  canCreateProject,
}: ProjectListProps) => {
  return (
    <div>
      <h3 className="text-xl font-medium mb-4">Projects</h3>
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {projects.length === 0 ? (
          <NoDataFound
            title="No projects found"
            description="Create a project to get started"
            buttonText={canCreateProject ? "Create Project" : undefined}
            buttonAction={onCreateProject}
          />
        ) : (
          projects.map((project) => {
            const projectProgress = getProjectProgress(project);

            return (
              <ProjectCard
                key={project._id}
                project={project}
                progress={projectProgress}
                workspaceId={workspaceId}
              />
            );
          })
        )}
      </div>
    </div>
  );
};
