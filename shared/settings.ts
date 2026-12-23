import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const jiraSettings = defineSettings({
  id: "jira",
  scope: "host",
  version: 1,
  schema: z.object({
    siteUrl: z.string().default(""),
    email: z.string().default(""),
    apiToken: z.string().default(""),
    sprintJql: z.string().default("assignee = currentUser() AND sprint in openSprints()"),
    myIssuesJql: z.string().default("assignee = currentUser() AND statusCategory != Done"),
    searchScopeJql: z.string().default("updated >= -20d"),
    storyPointsField: z.string().default("customfield_10206"),
    defaultProjectPath: z.string().default(""),
    bugBranchPrefix: z.string().default("fix"),
    featureBranchPrefix: z.string().default("feature"),
    baseRef: z.string().default("main"),
    namingPrompt: z.string().default(""),
    namingProvider: z.string().default("claude/claude-haiku-5-5"),
    agentProvider: z.string().default("claude/claude-opus-5-5"),
    agentThinking: z.string().default("high"),
    agentMode: z.string().default("auto"),
    agentPromptTemplate: z.string().default("Work on Jira ticket {key}."),
    estimateProvider: z.string().default("claude/claude-sonnet-5-5"),
    defaultProjectKey: z.string().default(""),
    defaultIssueType: z.string().default("Task"),
    triageEnabled: z.boolean().default(false),
    triageRepo: z.string().default(""),
    triageExtraRepos: z.string().default(""),
    triageScheduleId: z.string().default(""),
    triageFallbackScheduleId: z.string().default(""),
    triageProvider: z.string().default("claude/claude-opus-5-5"),
    triageFallbackProvider: z.string().default("pi/9router/worker"),
    triagePlanningProvider: z.string().default("claude/claude-opus-5-5"),
    triagePrompt: z.string().default(""),
    triageDatabasePath: z.string().default(""),
  }),
});

export type JiraSettings = z.output<typeof jiraSettings.schema>;
