import { lazy, Suspense } from "react";
import { Navigate, Routes, Route, useLocation } from "react-router-dom";
import ErrorBoundary from "../admin/components/ErrorBoundary";

import AdminLayout from "../admin/layout/AdminLayout";
import ProtectedRoutes from "../admin/components/ProtectedRoutes";
import PageLoader from "../shared/PageLoader";
import NotFound from '../shared/NotFound';
import { ThemeProvider } from "../theme/ThemeProvider";

// Staff accounts made only for coordination records have nothing else in the admin to open.
const coordinationOnly = () => {
    try {
        const admin = JSON.parse(localStorage.getItem("adminUser") || "null");
        return Boolean(admin && admin.role !== "super_admin" && (admin.permissions || []).length && admin.permissions.every((p) => p === "coordination" || p === "coordinationManage"));
    } catch { return false; }
};
const AdminLogin = lazy(() => import("../admin/pages/AdminLogin"));
const AdminDashboard = lazy(() => import("../admin/pages/AdminDashboard"));
const AddClass = lazy(() => import("../admin/pages/AddClass"));
const AddBoards = lazy(() => import("../admin/pages/AddBoards"));
const AddGroup = lazy(() => import("../admin/pages/AddGroup"));
const SubjectManagement = lazy(() => import("../admin/pages/SubjectManagement"));
const ChapterManagement = lazy(() => import("@/admin/pages/ChapterManagement"));
const TopicManagement = lazy(() => import("@/admin/pages/TopicsManagement"));
const BookManagement = lazy(() => import("@/admin/pages/BookManagement"));
const PastPaperManagement = lazy(() => import("@/admin/pages/PastPaperManagement"));
const NotesManagement = lazy(() => import("@/admin/pages/NotesManagement"));
const HomeStatsManagement = lazy(() => import("@/admin/pages/HomeStatsManagement"));
const TestimonialsManagement = lazy(() => import("@/admin/pages/TestimonialsManagement"));
const QuestionBankManagement = lazy(() => import("@/admin/pages/QuestionBankManagement"));
const AssessmentBuilder = lazy(() => import("@/admin/pages/AssessmentBuilder"));
const TestPublishing = lazy(() => import("@/admin/pages/TestPublishing"));
const AssessmentAnalytics = lazy(() => import("@/admin/pages/AssessmentAnalytics"));
const NewsManagement = lazy(() => import("@/admin/pages/NewsManagement"));
const AdminManagement = lazy(() => import("@/admin/pages/AdminManagement"));
const StudentManagement = lazy(() => import("@/admin/pages/StudentManagement"));
const AnswerSheetManagement = lazy(() => import("@/admin/pages/AnswerSheetManagement"));
const SchoolManagement = lazy(() => import("@/admin/pages/SchoolManagement"));
const PbaManagement = lazy(() => import("@/admin/pba/PbaManagement"));
const PaperList = lazy(() => import("@/admin/paperMaker/PaperList"));
const PaperEditor = lazy(() => import("@/admin/paperMaker/PaperEditor"));
const PbaPaperEditor = lazy(() => import("@/admin/paperMaker/PbaPaperEditor"));
const SchoolResults = lazy(() => import("@/admin/pages/SchoolResults"));
const CoordinationHome = lazy(() => import("@/admin/coordination/CoordinationHome"));
const CoordinationFile = lazy(() => import("@/admin/coordination/CoordinationFile"));
const WeekEditor = lazy(() => import("@/admin/coordination/WeekEditor"));

const AdminRoutes = () => {
    const location = useLocation();
    return (
        // An unexpected error on one admin page shows a message (and clears when you go to another page), never a blank screen.
        <ThemeProvider scope="admin"><ErrorBoundary fullPage label="This page" resetKey={location.pathname} resetLabel="Try again"><Suspense fallback={<PageLoader label="Loading admin workspace..." />}>
            <Routes>
                <Route path="/admin/login" element={<AdminLogin />} />

                <Route element={<ProtectedRoutes />}>
                    <Route path="/admin" element={<AdminLayout />}>
                        <Route index element={<Navigate to={coordinationOnly() ? "coordination" : "dashboard"} replace />} />
                        <Route path="dashboard" element={coordinationOnly() ? <Navigate to="/admin/coordination" replace /> : <AdminDashboard />} />
                        <Route path="academic-structure/add-class" element={<AddClass />} />
                        <Route path="academic-structure/add-board" element={<AddBoards />} />
                        <Route path="academic-structure/add-group" element={<AddGroup />} />
                        <Route path="academic-structure/manage-subject" element={<SubjectManagement />} />
                        <Route path="academic-structure/manage-chapters" element={<ChapterManagement />} />
                        <Route path="academic-structure/manage-topics" element={<TopicManagement />} />
                        <Route path="academic-structure/manage-books" element={<BookManagement />} />
                        <Route path="academic-structure/manage-past-papers" element={<PastPaperManagement />} />
                        <Route path="academic-structure/manage-answer-sheets" element={<AnswerSheetManagement />} />
                        <Route path="academic-structure/manage-notes" element={<NotesManagement />} />
                        <Route path="home-content/stats" element={<HomeStatsManagement />} />
                        <Route path="home-content/testimonials" element={<TestimonialsManagement />} />
                        <Route path="home-content/news" element={<NewsManagement />} />
                        <Route path="assessments/questions" element={<QuestionBankManagement />} />
                        <Route path="assessments/builder" element={<AssessmentBuilder />} />
                        <Route path="assessments/publishing" element={<TestPublishing />} />
                        <Route path="assessments/analytics" element={<AssessmentAnalytics />} />
                        <Route path="chapters/:chapterId/topics" element={<TopicManagement />} />
                        <Route path="admin-management" element={<AdminManagement />} />
                        <Route path="students" element={<StudentManagement />} />
                        <Route path="schools" element={<SchoolManagement />} />
                        <Route path="school-results" element={<SchoolResults />} />
                        <Route path="pba" element={<PbaManagement />} />
                        <Route path="papers" element={<PaperList />} />
                        <Route path="papers/new" element={<PaperEditor key="new" />} />
                        <Route path="papers/pba/new" element={<PbaPaperEditor key="new" />} />
                        <Route path="papers/pba/:id" element={<PbaPaperEditor />} />
                        <Route path="papers/:id" element={<PaperEditor />} />
                        <Route path="coordination" element={<CoordinationHome />} />
                        <Route path="coordination/week/:weekId" element={<WeekEditor />} />
                        <Route path="coordination/:fileId" element={<CoordinationFile />} />
                    </Route>
                </Route>

                <Route path="/admin/*" element={<NotFound admin />} />
            </Routes>
        </Suspense></ErrorBoundary></ThemeProvider>
    );
};

export default AdminRoutes;
