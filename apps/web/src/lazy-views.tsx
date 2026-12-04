import { lazy } from "react";

export const CustomerKnowledge = lazy(() =>
	import("./components/CustomerKnowledge").then((module) => ({ default: module.CustomerKnowledge })),
);
export const Publications = lazy(() =>
	import("./components/Publications").then((module) => ({ default: module.Publications })),
);
export const AgentPlatform = lazy(() =>
	import("./components/AgentPlatform").then((module) => ({ default: module.AgentPlatform })),
);
export const Articles = lazy(() => import("./components/Articles").then((module) => ({ default: module.Articles })));
export const Attribution = lazy(() =>
	import("./components/Attribution").then((module) => ({ default: module.Attribution })),
);
export const AuditLogs = lazy(() => import("./components/AuditLogs").then((module) => ({ default: module.AuditLogs })));
export const Diagnosis = lazy(() => import("./components/Diagnosis").then((module) => ({ default: module.Diagnosis })));
export const Evidence = lazy(() => import("./components/Evidence").then((module) => ({ default: module.Evidence })));
export const McpConnect = lazy(() =>
	import("./components/McpConnect").then((module) => ({ default: module.McpConnect })),
);
export const Monitoring = lazy(() =>
	import("./components/Monitoring").then((module) => ({ default: module.Monitoring })),
);
export const Overview = lazy(() => import("./components/Overview").then((module) => ({ default: module.Overview })));
export const Remediation = lazy(() =>
	import("./components/Remediation").then((module) => ({ default: module.Remediation })),
);
export const Report = lazy(() => import("./components/Report").then((module) => ({ default: module.Report })));
export const ServiceLogs = lazy(() =>
	import("./components/ServiceLogs").then((module) => ({ default: module.ServiceLogs })),
);
export const Settings = lazy(() => import("./components/Settings").then((module) => ({ default: module.Settings })));
