import { useState, useEffect, useMemo } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { getEntityById, queryEntities, saveEntity, deleteEntity } from '@/lib/db/pouchdb-compat'
import {
  loadCustomDocNames,
  saveCustomDocName,
  loadCustomFeeNames,
  saveCustomFeeItem
} from '@/lib/db/pouchdb'
import type { CustomFeeItem } from '@/lib/db/pouchdb'
import type { Student, Grade, Attendance, Payment, StudentDocument, FeeStructure } from '@/types'
import { formatDate, getInitials, cn } from '@/lib/utils'
import { StudentPhoto } from '@/components/ui/student-photo'
import { AttendanceHistory } from './AttendanceHistory'
import { GradeHistory } from './GradeHistory'
import { usePeriods } from '@/lib/db/hooks'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { PageHeader, DetailHeader, InfoGrid, EmptyState } from '@/components/layout/page'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter
} from '@/components/ui/dialog'
import { Combobox } from '@/components/ui/combobox'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Separator } from '@/components/ui/separator'
import {
  Pencil2Icon,
  PlusIcon,
  TrashIcon,
  DownloadIcon
} from '@radix-ui/react-icons'
import { PrinterIcon, Check as CheckIcon } from 'lucide-react'
import { generateReceipt } from '@/lib/pdf/receipt'
import { ExportMenu } from '@/components/ui/export-menu'
import { exportStudentProfile } from '@/lib/export/exporters'
import { useSchoolYear, yearIdOf, monthsOf, type SchoolYear } from '@/lib/school-year'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { CalendarRange, ChevronDown } from 'lucide-react'

/** Montant en ariary, séparateur d'espace à la française : « 60 000 Ar ». */
function ar(n: number): string {
  return `${Math.round(n).toLocaleString('fr-FR')} Ar`
}

const STATUS_PILL: Record<string, [string, string]> = {
  paid: ['Payé', 'bg-success/10 text-success'],
  partial: ['Partiel', 'bg-highlight/20 text-highlight-foreground'],
  overdue: ['En retard', 'bg-destructive/10 text-destructive'],
  pending: ['En attente', 'bg-highlight/20 text-highlight-foreground'],
}

function StatusPill({ status }: { status: string }): JSX.Element {
  const [label, tone] = STATUS_PILL[status] ?? STATUS_PILL.pending
  return <span className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold', tone)}>{label}</span>
}


const statusLabels: Record<
  string,
  { label: string; variant: 'default' | 'secondary' | 'outline' | 'destructive' }
> = {
  active: { label: 'Actif', variant: 'default' },
  inactive: { label: 'Inactif', variant: 'secondary' },
  graduated: { label: 'Diplômé', variant: 'outline' },
  suspended: { label: 'Suspendu', variant: 'destructive' }
}

const genderLabel: Record<string, string> = {
  M: 'Masculin',
  F: 'Féminin'
}

export function StudentDetailPage() {
  const navigate = useNavigate()
  const { id } = useParams()

  const { data: student, isLoading } = useQuery({
    queryKey: ['student', id],
    queryFn: async () => {
      if (!id) return null
      const doc = await getEntityById<Student>('Student', id)
      console.log('STUDENT_DETAIL doc', doc)
      return doc
    },
    enabled: !!id
  })

  const { data: classes } = useQuery({
    queryKey: ['classes'],
    queryFn: async () => {
      const docs = await queryEntities<any>('Class')
      console.log('CLASSES docs', docs)
      return docs
    },
    enabled: !!student
  })

  const { periods } = usePeriods()

  // La fiche montre le parcours de l'élève : on lit toutes ses années, puis
  // on affiche celle choisie (par défaut l'année de travail).
  const { data: allGrades } = useQuery({
    queryKey: ['student-grades', id, 'toutes-annees'],
    queryFn: async () => {
      const items = await queryEntities<Grade>('Grade', { studentId: id, academicYear: 'all' })
      return items ?? []
    },
    enabled: !!student
  })

  const { data: subjects } = useQuery({
    queryKey: ['subjects'],
    queryFn: () => queryEntities<any>('Subject'),
  })

  const subjectNameMap = useMemo(() => {
    const map = new Map<string, string>()
    if (subjects) {
      subjects.forEach((s: any) => map.set(s.id, s.name))
    }
    return map
  }, [subjects])

  const { data: allAttendance } = useQuery({
    queryKey: ['student-attendance', id, 'toutes-annees'],
    queryFn: async () => queryEntities<Attendance>('Attendance', { studentId: id, academicYear: 'all' }),
    enabled: !!student
  })

  const { data: allPayments } = useQuery({
    queryKey: ['student-payments', id, 'toutes-annees'],
    queryFn: async () => {
      const items = await queryEntities<Payment>('Payment', { studentId: id, academicYear: 'all' })
      return items ?? []
    },
    enabled: !!student
  })

  const { data: enrollments } = useQuery({
    queryKey: ['student-enrollments', id, 'toutes-annees'],
    queryFn: async () => queryEntities<any>('StudentEnrollment', { studentId: id, academicYear: 'all' }),
    enabled: !!student
  })

  // ── Année affichée sur la fiche ──────────────────────────────────────────
  const { years, working, current, isArchive } = useSchoolYear()
  const [viewYearId, setViewYearId] = useState<string | null>(null)
  const viewYear: SchoolYear | null = years.find((y) => y.id === viewYearId) ?? working

  // Années où l'élève a laissé une trace (inscription, note, appel, paiement),
  // plus l'année de travail ; de la plus récente à la plus ancienne.
  const studentYears = useMemo(() => {
    const ids = new Set<string>()
    if (working) ids.add(working.id)
    for (const e of enrollments ?? []) { const y = yearIdOf('StudentEnrollment', e); if (y) ids.add(y) }
    for (const g of allGrades ?? []) { const y = yearIdOf('Grade', g); if (y) ids.add(y) }
    for (const a of allAttendance ?? []) { const y = yearIdOf('Attendance', a); if (y) ids.add(y) }
    for (const p of allPayments ?? []) { const y = yearIdOf('Payment', p); if (y) ids.add(y) }
    return years.filter((y) => ids.has(y.id)).reverse()
  }, [years, working, enrollments, allGrades, allAttendance, allPayments])

  const grades = useMemo(
    () => (allGrades ?? []).filter((g) => yearIdOf('Grade', g) === viewYear?.id),
    [allGrades, viewYear?.id]
  )
  const attendance = useMemo(
    () => (allAttendance ?? []).filter((a) => yearIdOf('Attendance', a) === viewYear?.id),
    [allAttendance, viewYear?.id]
  )
  const payments = useMemo(
    () => (allPayments ?? []).filter((p) => yearIdOf('Payment', p) === viewYear?.id),
    [allPayments, viewYear?.id]
  )

  const { data: dbFees } = useQuery({
    queryKey: ['student-fees', student?.classId],
    queryFn: async () => {
      const [allFees, allClasses] = await Promise.all([
        queryEntities<FeeStructure>('FeeStructure'),
        queryEntities<any>('Class'),
      ])
      const studentClass = allClasses?.find((c: any) => c.id === student?.classId)
      const levelId = studentClass?.levelId
      const filtered = (allFees ?? []).filter(
        (f) => f.isActive !== false && (!f.levelId || (levelId && f.levelId === levelId))
      )
      return { all: allFees ?? [], filtered: filtered.length > 0 ? filtered : (allFees ?? []).filter((f) => f.isActive !== false) }
    },
    enabled: !!student,
  })

  const { data: documents } = useQuery({
    queryKey: ['student-documents', id],
    queryFn: async () => {
      const items = await queryEntities<StudentDocument>('StudentDocument', { studentId: id })
      return items ?? []
    },
    enabled: !!student
  })

  const { data: parentUsers } = useQuery({
    queryKey: ['parent-users'],
    queryFn: async () => {
      const all = await queryEntities<any>('User')
      return all.filter((u) => u.role === 'PARENT')
    }
  })

  const parentMap = new Map(parentUsers?.map((u) => [u.id, u]) ?? [])

  const queryClient = useQueryClient()
  const [docDialogOpen, setDocDialogOpen] = useState(false)
  const [docFileName, setDocFileName] = useState('')
  const [docNotes, setDocNotes] = useState('')
  const [deleteDocId, setDeleteDocId] = useState<string | null>(null)
  const [showOtherInput, setShowOtherInput] = useState(false)
  const [customDocName, setCustomDocName] = useState('')
  const [customNames, setCustomNames] = useState<string[]>([])
  const [docFile, setDocFile] = useState<{
    data: string
    mime: string
    name: string
    size: number
  } | null>(null)
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false)
  const [paymentFeeId, setPaymentFeeId] = useState('')
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('espèces')
  const [paymentReference, setPaymentReference] = useState('')
  const [showOtherFee, setShowOtherFee] = useState(false)
  const [paymentFeeDisabled, setPaymentFeeDisabled] = useState(false)
  const [viewPayment, setViewPayment] = useState<Payment | null>(null)
  const [customFeeName, setCustomFeeName] = useState('')
  const [customFeeAmount, setCustomFeeAmount] = useState('')
  const [customFeeItems, setCustomFeeItems] = useState<CustomFeeItem[]>([])
  const [selectedMonths, setSelectedMonths] = useState<string[]>([])

  const savePaymentMutation = useMutation({
    mutationFn: async (data: any) => {
      await saveEntity('Payment', data)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['student-payments', id] })
      setPaymentDialogOpen(false)
      setPaymentFeeId('')
      setPaymentAmount('')
      setPaymentReference('')
      setShowOtherFee(false)
      setCustomFeeName('')
      setCustomFeeAmount('')
      toast.success('Paiement enregistré')
    },
    onError: () => toast.error("Erreur lors de l'enregistrement du paiement")
  })

  useEffect(() => {
    if (!docDialogOpen) {
      setDocFileName('')
      setDocNotes('')
      setShowOtherInput(false)
      setCustomDocName('')
      setDocFile(null)
    }
  }, [docDialogOpen])

  useEffect(() => {
    if (!paymentDialogOpen) {
      setShowOtherFee(false)
      setCustomFeeName('')
      setCustomFeeAmount('')
      setSelectedMonths([])
    }
  }, [paymentDialogOpen])

  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      setDocFile({
        data: reader.result as string,
        mime: file.type,
        name: file.name,
        size: file.size
      })
    }
    reader.readAsDataURL(file)
  }

  useEffect(() => {
    ;(async () => {
      const names = await loadCustomDocNames()
      setCustomNames(names)
    })()
  }, [])

  useEffect(() => {
    ;(async () => {
      const items = await loadCustomFeeNames()
      setCustomFeeItems(items)
    })()
  }, [])

  const allFees = useMemo(() => {
    const fees: (FeeStructure & { id: string })[] = [...(dbFees?.filtered ?? [])]
    const dbLabels = new Set(fees.map((f) => f.label.toLowerCase()))
    for (const item of customFeeItems) {
      if (!dbLabels.has(item.name.toLowerCase())) {
        fees.push({
          id: `custom_${item.name}`,
          label: item.name,
          amount: item.amount,
          dueDay: 15,
          feeType: 'OTHER',
          isActive: true,
        })
      }
    }
    return fees
  }, [dbFees, customFeeItems])

  const feeLabelMap = useMemo(() => {
    const map: Record<string, string> = {}
    for (const f of dbFees?.all ?? []) {
      map[f.id] = f.label
    }
    for (const item of customFeeItems) {
      map[`custom_${item.name}`] = item.name
    }
    return map
  }, [dbFees, customFeeItems])

  const selectedFee = useMemo(() => {
    if (!paymentFeeId || paymentFeeId === '__custom__') return null
    return allFees.find((f) => f.id === paymentFeeId) ?? null
  }, [paymentFeeId, allFees])

  // Mois de l'écolage : ceux de l'année scolaire affichée (de la rentrée à la
  // fin d'année), et non plus de janvier à décembre d'une année civile.
  const academicMonths = useMemo(() => {
    const monthNames = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre']
    if (!viewYear) return []
    return monthsOf(viewYear).map((key) => ({
      value: key,
      label: `${monthNames[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`,
    }))
  }, [viewYear])

  /**
   * Une ligne par frais, calculée une seule fois : le récapitulatif (total dû,
   * payé, reste) et le tableau des frais lisent les mêmes chiffres.
   * Écolage : 12 mensualités ; un mois compte comme payé s'il est noté
   * (« AAAA-MM ») ou couvert par les montants versés sur ce frais.
   */
  const feeRows = useMemo(() => {
    return allFees.map((fee) => {
      const feePayments = (payments ?? []).filter((p) => p.feeStructureId === fee.id)
      const paidSum = feePayments.reduce((acc, p) => acc + (p.paidAmount || 0), 0)
      const isTuition = fee.feeType === 'TUITION' || fee.id === 'monthly'
      if (isTuition) {
        const totalMonths = Math.max(1, academicMonths.length || 12)
        const noted = new Set(
          feePayments.flatMap((p) => {
            const m = p.notes?.match(/^(\d{4}-\d{2})$/)
            return m ? [m[1]] : []
          })
        ).size
        const byAmount = fee.amount > 0 ? Math.floor(paidSum / fee.amount) : 0
        const paidCount = Math.min(totalMonths, Math.max(noted, byAmount))
        const due = fee.amount * totalMonths
        const paid = Math.min(due, Math.max(paidSum, paidCount * fee.amount))
        return { fee, isTuition, totalMonths, paidCount, due, paid, rest: due - paid }
      }
      const due = fee.amount
      const paid = Math.min(due, paidSum)
      return { fee, isTuition, totalMonths: 0, paidCount: 0, due, paid, rest: due - paid }
    })
  }, [allFees, payments, academicMonths.length])

  const paidMonthKeys = useMemo(() => {
    // Mois déjà payés pour le frais d'écolage choisi (et non plus le seul
    // identifiant « monthly » : les écolages par niveau ont leur propre id).
    const monthlyPayments = (payments ?? []).filter(
      (p) => p.feeStructureId === (selectedFee?.id ?? 'monthly')
    )
    return new Set(monthlyPayments.flatMap((p) => {
      const m = p.notes?.match(/^(\d{4}-\d{2})$/)
      return m ? [m[1]] : []
    }))
  }, [payments, selectedFee?.id])

  const PREDEFINED_DOC_NAMES = [
    'Acte de naissance',
    'Certificat de scolarité',
    'Bulletin',
    "Photo d'identité",
    'Certificat médical',
    'Carnet de santé',
    "Fiche d'inscription",
    'Contrat de scolarité',
    'Relevé de notes',
    'Attestation',
    'Diplôme',
    'Autorisation parentale',
    'Convention de stage',
    'Autre'
  ]

  const allDocNames = [...new Set([...PREDEFINED_DOC_NAMES, ...customNames])]
  const docNameOptions = allDocNames.map((n) => ({ value: n, label: n }))

  function handleDocNameChange(value: string) {
    if (value === 'Autre') {
      setShowOtherInput(true)
      setDocFileName('')
    } else {
      setShowOtherInput(false)
      setDocFileName(value)
      setCustomDocName('')
    }
  }

  const finalFileName = showOtherInput ? customDocName : docFileName

  async function handleAddDocument() {
    const name = finalFileName
    if (!name || !id) return
    if (showOtherInput && !PREDEFINED_DOC_NAMES.includes(name)) {
      await saveCustomDocName(name)
      setCustomNames((prev) => (prev.includes(name) ? prev : [...prev, name]))
    }
    await saveEntity('StudentDocument', {
      studentId: id,
      fileName: name,
      notes: docNotes,
      fileData: docFile?.data,
      fileMimeType: docFile?.mime,
      fileOriginalName: docFile?.name,
      fileSize: docFile?.size,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    })
    setDocDialogOpen(false)
    queryClient.invalidateQueries({ queryKey: ['student-documents', id] })
  }

  function handleDownloadDocument(doc: StudentDocument) {
    if (!doc.fileData) return
    const link = document.createElement('a')
    link.href = doc.fileData
    link.download = doc.fileOriginalName || `${doc.fileName}.pdf`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  async function handleDeleteDocument(docId: string) {
    await deleteEntity('StudentDocument', docId)
    setDeleteDocId(null)
    queryClient.invalidateQueries({ queryKey: ['student-documents', id] })
  }

  async function handleRecordPayment() {
    if (!id || !paymentAmount) return

    if (selectedFee?.feeType === 'TUITION' && selectedMonths.length > 0) {
      const monthlyTuition = selectedFee.amount
      await Promise.all(selectedMonths.map((monthKey) => {
        // Échéance : le jour d'échéance du mois payé (et non un mois après aujourd'hui).
        const dueDay = String(Math.min(28, Math.max(1, selectedFee.dueDay || 15))).padStart(2, '0')
        const dueDate = new Date(`${monthKey}-${dueDay}T12:00:00`)
        // Suffixe dérivé de l'UUID du paiement : deux postes hors ligne ne
        // peuvent pas émettre le même numéro de reçu (unicité par tenant
        // imposée en base).
        const paymentId = crypto.randomUUID()
        return saveEntity('Payment', {
          id: paymentId,
          studentId: id,
          feeStructureId: selectedFee.id,
          amount: monthlyTuition,
          paidAmount: monthlyTuition,
          dueDate: dueDate.toISOString().split('T')[0],
          status: 'paid',
          paymentMethod,
          reference: paymentReference || undefined,
          receiptNumber: `REC-${Date.now()}-${paymentId.slice(0, 6).toUpperCase()}`,
          paidAt: new Date().toISOString(),
          notes: monthKey,
          // Le paiement appartient à l'année des mois réglés, même payé plus
          // tard (arriéré de l'année précédente).
          academicYearId: viewYear?.id,
        })
      }))
      queryClient.invalidateQueries({ queryKey: ['student-payments', id] })
      setPaymentDialogOpen(false)
      setPaymentFeeId('')
      setPaymentAmount('')
      setPaymentReference('')
      setShowOtherFee(false)
      setCustomFeeName('')
      setCustomFeeAmount('')
      setSelectedMonths([])
      toast.success(`${selectedMonths.length} mois payés`)
      return
    }

    let feeId = paymentFeeId
    let payAmount = Number(paymentAmount)
    let notes = paymentReference || undefined

    if (paymentFeeId === '__custom__' || !paymentFeeId) {
      const name = customFeeName || `libre_${Date.now()}`
      const amount = customFeeAmount ? Number(customFeeAmount) : payAmount
      feeId = `custom_${name}`
      payAmount = amount
      if (name && !customFeeItems.some((i) => i.name === name)) {
        saveCustomFeeItem({ name, amount }).then(() =>
          setCustomFeeItems((prev) => [...prev, { name, amount }])
        )
      }
    } else if (selectedFee?.feeType === 'ANNUAL') {
      notes = viewYear ? `Année scolaire ${viewYear.label}` : `Année: ${new Date().getFullYear()}`
    }
    const dueDate = new Date()
    dueDate.setDate(selectedFee?.dueDay || 15)
    if (dueDate < new Date()) dueDate.setMonth(dueDate.getMonth() + 1)
    const paymentId = crypto.randomUUID()
    savePaymentMutation.mutate({
      id: paymentId,
      studentId: id,
      feeStructureId: feeId,
      amount: payAmount,
      paidAmount: payAmount,
      dueDate: dueDate.toISOString().split('T')[0],
      status: 'paid',
      paymentMethod,
      reference: paymentReference || undefined,
      receiptNumber: `REC-${Date.now()}-${paymentId.slice(0, 6).toUpperCase()}`,
      paidAt: new Date().toISOString(),
      notes,
      academicYearId: viewYear?.id,
    } as any)
  }

  function formatNotes(text: string | undefined) {
    if (!text) return '-'
    const monthNames = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre']
    return text
      .replace(/(\d{4})-(\d{2})/g, (_, y, m) => `${monthNames[parseInt(m) - 1]} ${y}`)
      .replace(/^Année: (\d{4})$/, 'Année $1')
  }

  async function handlePrintReceipt(payment: Payment) {
    const studentName = `${student?.firstName || ''} ${student?.lastName || ''}`.trim()
    const className =
      student?.class?.name ?? classes?.find((c: any) => c.id === student?.classId)?.name ?? ''
    const fee = allFees.find((f) => f.id === payment.feeStructureId)
    await generateReceipt({
      payment,
      studentName,
      className,
      registrationNumber: student?.registrationNumber,
      studentPhotoUrl: student?.photoUrl,
      feeLabel: fee?.label,
    })
  }

  if (isLoading) {
    return (
      <div className="flex h-48 items-center justify-center text-muted-foreground">
        Chargement...
      </div>
    )
  }

  if (!student) {
    return (
      <EmptyState
        title="Élève introuvable"
        description="Cet élève n'existe pas localement. Vérifiez la synchronisation."
        action={
          <Button variant="outline" onClick={() => navigate('/students')}>
            Retour à la liste
          </Button>
        }
      />
    )
  }

  const status = statusLabels[student.status] || statusLabels.active
  const initials = getInitials(student.firstName, student.lastName)
  const studentAge = (() => {
    if (!student.birthDate) return null
    const d = new Date(student.birthDate)
    if (Number.isNaN(d.getTime())) return null
    const now = new Date()
    let age = now.getFullYear() - d.getFullYear()
    if (now.getMonth() < d.getMonth() || (now.getMonth() === d.getMonth() && now.getDate() < d.getDate())) age--
    return age >= 0 && age < 120 ? age : null
  })()

  const className =
    student.class?.name ??
    classes?.find((c: any) => c.id === student.classId)?.name ??
    student.classId

  return (
    <div className="space-y-6">
      <PageHeader
        backTo="/students"
        title="Fiche élève"
        actions={
          <>
            <ExportMenu onExport={(format) => exportStudentProfile(id!, format)} label="Exporter la fiche" />
            <Button onClick={() => navigate(`/students/${id}/edit`)}>
              <Pencil2Icon className="mr-2 h-4 w-4" />
              Modifier
            </Button>
          </>
        }
      />

      <DetailHeader
        avatar={
          <StudentPhoto
            src={student.photoUrl}
            alt={student.firstName}
            initials={initials}
            className="h-20 w-20 rounded-3xl"
            entityId={student.id}
            fallbackClassName="rounded-3xl text-2xl"
          />
        }
        title={`${student.firstName ?? ''} ${student.lastName}`.trim()}
        subtitle={[genderLabel[student.gender], studentAge != null ? `${studentAge} ans` : null, student.birthDate ? `né${student.gender === 'F' ? 'e' : ''} le ${formatDate(student.birthDate)}` : null].filter(Boolean).join(' · ')}
        badges={<Badge variant={status.variant}>{status.label}</Badge>}
        meta={
          <>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/70 px-2.5 py-1 font-mono text-xs text-foreground dark:bg-white/5">
              {student.registrationNumber || 'Sans matricule'}
            </span>
            {className ? (
              <button
                type="button"
                onClick={() => (student.classId ? navigate(`/classes/${student.classId}`) : undefined)}
                className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary hover:bg-primary/15"
              >
                Classe {className}
              </button>
            ) : (
              <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                Non affecté à une classe
              </span>
            )}
            {student.enrollmentDate && <span className="self-center">Inscrit le {formatDate(student.enrollmentDate)}</span>}
          </>
        }
      />

      <Tabs defaultValue="infos">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="infos">Infos</TabsTrigger>
            <TabsTrigger value="grades">Notes</TabsTrigger>
            <TabsTrigger value="attendance">Présences</TabsTrigger>
            <TabsTrigger value="payments">Paiements</TabsTrigger>
            <TabsTrigger value="documents">Documents</TabsTrigger>
          </TabsList>
          {viewYear && (
            <StudentYearPicker
              years={studentYears}
              value={viewYear}
              current={current}
              classOf={(y) => {
                const e = (enrollments ?? []).find((en: any) => yearIdOf('StudentEnrollment', en) === y.id)
                const cid = e?.classId ?? (y.id === current?.id ? student?.classId : null)
                return classes?.find((c: any) => c.id === cid)?.name ?? null
              }}
              onChange={(y) => setViewYearId(y.id)}
              disabled={isArchive}
            />
          )}
        </div>

        <TabsContent value="infos" className="space-y-4 mt-4">
          <Card>
            <CardHeader className="pb-4">
              <CardTitle className="text-base">Identité</CardTitle>
            </CardHeader>
            <CardContent>
              <InfoGrid
                columns={3}
                items={[
                  { label: 'Nom', value: student.lastName },
                  { label: 'Prénom', value: student.firstName },
                  { label: 'Matricule', value: student.registrationNumber || 'Non défini' },
                  { label: 'Date de naissance', value: formatDate(student.birthDate) },
                  { label: 'Âge', value: studentAge != null ? `${studentAge} ans` : null },
                  { label: 'Genre', value: genderLabel[student.gender] },
                ]}
              />
            </CardContent>
          </Card>

          <div className="grid gap-4 sm:grid-cols-2">
            <Card>
              <CardHeader className="pb-4">
                <CardTitle className="text-base">Contact</CardTitle>
              </CardHeader>
              <CardContent>
                {(
                  <InfoGrid
                    items={[
                      { label: 'Adresse', value: student.address, wide: true },
                      { label: 'Téléphone', value: (student as any).phone },
                      {
                        label: 'Parent(s) / Tuteur(s)',
                        wide: true,
                        value:
                          student.parents && student.parents.length > 0 ? (
                            <ul className="space-y-1">
                              {student.parents.map((link: any) => {
                                const parentId = link.parent?.id ?? link.parentId
                                const parentUser = parentMap.get(parentId)
                                const name = link.parent
                                  ? `${link.parent.firstName} ${link.parent.lastName}`
                                  : parentUser
                                    ? `${parentUser.firstName || ''} ${parentUser.lastName || ''}`.trim()
                                    : parentId
                                return (
                                  <li key={link.id ?? parentId}>
                                    <button
                                      onClick={() => navigate(`/parents/${parentId}`)}
                                      className="font-medium text-primary hover:underline"
                                    >
                                      {name}
                                    </button>
                                    <span className="ml-2 text-xs text-muted-foreground">
                                      {link.relation === 'TUTEUR' ? 'Tuteur' : 'Parent'}
                                      {link.isPrimary ? ' · Principal' : ''}
                                    </span>
                                  </li>
                                )
                              })}
                            </ul>
                          ) : null,
                      },
                    ]}
                  />
                )}
                {!student.address && !(student as any).phone && (!student.parents || student.parents.length === 0) && (
                  <p className="mt-4 text-xs text-muted-foreground">
                    Aucune coordonnée renseignée —{' '}
                    <button type="button" className="text-primary hover:underline" onClick={() => navigate(`/students/${id}/edit`)}>compléter la fiche</button>
                  </p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-4">
                <CardTitle className="text-base">Scolarité</CardTitle>
              </CardHeader>
              <CardContent>
                <InfoGrid
                  items={[
                    { label: 'Classe', value: className },
                    { label: 'Inscrit le', value: formatDate(student.enrollmentDate) },
                  ]}
                />
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="grades" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Notes</CardTitle>
            </CardHeader>
            <CardContent>
              <GradeHistory
                grades={grades ?? []}
                subjectName={(sid) => subjectNameMap.get(sid) ?? sid}
                periods={periods}
              />
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="attendance" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Présences</CardTitle>
            </CardHeader>
            <CardContent>
              <AttendanceHistory records={attendance ?? []} />
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="payments" className="mt-4 space-y-4">
          {(() => {
            const totalDue = feeRows.reduce((acc, r) => acc + r.due, 0)
            const paid = feeRows.reduce((acc, r) => acc + r.paid, 0)
            const rest = Math.max(0, totalDue - paid)
            const ratio = totalDue > 0 ? Math.min(paid / totalDue, 1) : 0
            return (
              <Card>
                <CardContent className="p-5">
                  <div className="grid gap-4 sm:grid-cols-3">
                    {([
                      ['Total dû', totalDue, 'text-foreground'],
                      ['Total payé', paid, 'text-success'],
                      ['Reste à payer', rest, rest > 0 ? 'text-destructive' : 'text-success'],
                    ] as const).map(([label, value, color]) => (
                      <div key={label}>
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
                        <p className={cn('mt-1 font-display text-2xl font-semibold tabular-nums', color)}>{value.toLocaleString('fr-FR')} Ar</p>
                      </div>
                    ))}
                  </div>
                  <div className="mt-4">
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>Progression du règlement</span>
                      <span className="tabular-nums">{totalDue > 0 ? `${Math.round(ratio * 100)} %` : '—'}</span>
                    </div>
                    <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div className={cn('h-full rounded-full transition-all', ratio >= 1 ? 'bg-success' : 'bg-primary')} style={{ width: `${ratio * 100}%` }} />
                    </div>
                  </div>
                </CardContent>
              </Card>
            )
          })()}

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Frais de scolarité</CardTitle>
             
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Libellé</TableHead>
                    <TableHead>Montant</TableHead>
                    <TableHead>Payé</TableHead>
                    <TableHead>Reste</TableHead>
                    <TableHead>Statut</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {allFees.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6}>
                        <EmptyState title="Aucun frais défini" className="py-8" />
                      </TableCell>
                    </TableRow>
                  ) : (
                    feeRows.map(({ fee, isTuition, totalMonths, paidCount, paid, rest }) => {
                      const status = rest <= 0 ? 'paid' : paid > 0 ? 'partial' : 'pending'
                      const isCustom = fee.id.startsWith('custom_')
                      return (
                        <TableRow key={fee.id}>
                          <TableCell className="font-medium">
                            {fee.label}
                            {isTuition && (
                              <span className="ml-2 text-xs font-normal text-muted-foreground">
                                {paidCount}/{totalMonths} mois
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {ar(fee.amount)}
                            {isTuition && <span className="text-muted-foreground"> / mois</span>}
                          </TableCell>
                          <TableCell className="tabular-nums">{ar(paid)}</TableCell>
                          <TableCell className={cn('tabular-nums font-medium', rest > 0 ? 'text-destructive' : 'text-success')}>
                            {ar(Math.max(0, rest))}
                          </TableCell>
                          <TableCell>
                            <StatusPill status={status} />
                          </TableCell>
                          <TableCell className="text-right">
                            {rest > 0 ? (
                              <Button
                                size="sm"
                                onClick={() => {
                                  setPaymentFeeDisabled(true)
                                  setPaymentFeeId(fee.id)
                                  if (isTuition) {
                                    setPaymentAmount(String(fee.amount))
                                    setShowOtherFee(false)
                                  } else if (isCustom) {
                                    setCustomFeeName(fee.label)
                                    setCustomFeeAmount(String(fee.amount))
                                    setPaymentAmount(String(rest))
                                    setShowOtherFee(true)
                                  } else {
                                    setPaymentAmount(String(rest))
                                    setShowOtherFee(false)
                                  }
                                  setPaymentDialogOpen(true)
                                }}
                              >
                                <PlusIcon className="h-3.5 w-3.5" />
                                Payer
                              </Button>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-success">
                                <CheckIcon className="h-3.5 w-3.5" />
                                Soldé
                              </span>
                            )}
                          </TableCell>
                        </TableRow>
                      )
                    })
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Historique des paiements</CardTitle>
              <Button
                size="sm"
                onClick={() => {
                  setPaymentFeeId('')
                  setPaymentAmount('')
                  setShowOtherFee(true)
                  setPaymentFeeDisabled(false)
                  setPaymentDialogOpen(true)
                }}
              >
                <PlusIcon className="mr-1 h-3 w-3" />
                Nouveau paiement
              </Button>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Libellé</TableHead>
                    <TableHead>Montant</TableHead>
                    <TableHead>Méthode</TableHead>
                    <TableHead>Référence</TableHead>
                    <TableHead className="max-w-[200px]">Notes</TableHead>
                    <TableHead>Statut</TableHead>
                    <TableHead className="text-right">Reçu</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(payments ?? []).length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8}>
                        <EmptyState title="Aucun paiement enregistré" className="py-8" />
                      </TableCell>
                    </TableRow>
                  ) : (
                    (payments ?? [])
                      .sort(
                        (a, b) =>
                          new Date(b.paidAt || b.dueDate).getTime() -
                          new Date(a.paidAt || a.dueDate).getTime()
                      )
                      .map((payment) => {
                        return (
                          <TableRow key={payment.id} className="cursor-pointer" onClick={() => setViewPayment(payment)}>
                            <TableCell>{formatDate(payment.paidAt || payment.dueDate)}</TableCell>
                            <TableCell>
                              {feeLabelMap[payment.feeStructureId ?? ''] ||
                                (payment.feeStructureId === 'monthly' ? 'Écolage mensuel' :
                                 payment.feeStructureId === 'annual' ? 'Frais annuels' :
                                 payment.feeStructureId?.replace(/^custom_/, '') || 'Frais de scolarité')}
                            </TableCell>
                            <TableCell className="tabular-nums">{ar(payment.paidAmount)}</TableCell>
                            <TableCell>{payment.paymentMethod || '-'}</TableCell>
                            <TableCell className="text-xs text-muted-foreground">
                              {payment.reference || '-'}
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground max-w-[200px] truncate" title={formatNotes(payment.notes)}>
                              {formatNotes(payment.notes)}
                            </TableCell>
                            <TableCell>
                              <StatusPill status={payment.status} />
                            </TableCell>
                            <TableCell className="text-right">
                              <Button
                                size="icon"
                                variant="ghost"
                                onClick={(e) => { e.stopPropagation(); handlePrintReceipt(payment) }}
                                title="Imprimer le reçu"
                              >
                                <PrinterIcon className="h-4 w-4" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        )
                      })
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Dialog open={paymentDialogOpen} onOpenChange={setPaymentDialogOpen}>
            <DialogContent className="sm:max-w-[500px]">
              <DialogHeader>
                <DialogTitle>Enregistrer un paiement</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 py-2">
                <div className="space-y-2">
                  <label className="text-sm font-medium">Frais</label>
                      <Combobox
                        disabled={paymentFeeDisabled}
                        options={[
                          { value: '__custom__', label: 'Autre (montant libre)' },
                          ...(dbFees?.filtered ?? []).map((f) => ({
                            value: f.id,
                            label: `${f.label} (${f.amount.toLocaleString()} Ar)`
                          })),
                          ...customFeeItems.map((item) => ({
                            value: `custom_${item.name}`,
                            label: `${item.name} (${item.amount.toLocaleString()} Ar)`
                          })),
                        ]}
                        value={
                          paymentFeeId === '__custom__' || !paymentFeeId ? '__custom__' : paymentFeeId
                        }
                        onValueChange={(v) => {
                          setPaymentFeeId(v)
                          setShowOtherFee(v === '__custom__')
                          if (v === '__custom__' || !v) {
                            setPaymentAmount('')
                            setCustomFeeName('')
                            setCustomFeeAmount('')
                          } else if (v.startsWith('custom_')) {
                            const item = customFeeItems.find((i) => `custom_${i.name}` === v)
                            if (item) {
                              setCustomFeeName(item.name)
                              setCustomFeeAmount(String(item.amount))
                              setPaymentAmount(String(item.amount))
                            }
                          } else {
                            const fee = allFees.find((f) => f.id === v)
                            if (fee) setPaymentAmount(String(fee.amount))
                          }
                        }}
                        placeholder="Sélectionner..."
                        searchPlaceholder="Rechercher..."
                      />
                      {showOtherFee && (
                        <div className="space-y-2 mt-2">
                          <label className="text-sm font-medium">Nom personnalisé</label>
                          <Input
                            placeholder="Ex: Frais de transport..."
                            value={customFeeName}
                            onChange={(e) => setCustomFeeName(e.target.value)}
                            autoFocus
                          />
                          <label className="text-sm font-medium mt-2">Montant dû (Ar)</label>
                          <Input
                            type="number"
                            placeholder="0"
                            value={customFeeAmount}
                            onChange={(e) => setCustomFeeAmount(e.target.value)}
                          />
                          <p className="text-xs text-muted-foreground">Ce nom et montant seront enregistrés pour les prochains paiements</p>
                        </div>
                      )}
                      {selectedFee?.feeType === 'TUITION' && academicMonths.length > 0 && (
                        <div className="space-y-2 mt-2">
                          <p className="text-xs text-muted-foreground">Année scolaire {viewYear?.label}</p>
                          <label className="text-sm font-medium">Mois à payer</label>
                          <div className="grid grid-cols-2 gap-1 max-h-40 overflow-y-auto border rounded-md p-2">
                            {academicMonths.map((m) => {
                              const checked = selectedMonths.includes(m.value)
                              const alreadyPaid = paidMonthKeys.has(m.value)
                              return (
                                <label key={m.value} className={`flex items-center gap-2 text-sm rounded px-1 py-0.5 ${alreadyPaid ? 'text-muted-foreground line-through cursor-not-allowed' : 'cursor-pointer hover:bg-accent'}`}>
                                  <Checkbox
                                    checked={checked || alreadyPaid}
                                    disabled={alreadyPaid}
                                    onCheckedChange={() => {
                                      if (alreadyPaid) return
                                      const next = checked
                                        ? selectedMonths.filter((v) => v !== m.value)
                                        : [...selectedMonths, m.value]
                                      setSelectedMonths(next)
                                      const monthlyTuition = selectedFee?.amount || 0
                                      setPaymentAmount(String(next.length * monthlyTuition))
                                    }}
                                  />
                                  {m.label}
                                </label>
                              )
                            })}
                          </div>
                          {selectedMonths.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {selectedMonths.map((key) => {
                                const monthNames = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre']
                                const [y, m] = key.split('-')
                                const label = `${monthNames[parseInt(m) - 1]} ${y}`
                                return (
                                  <Badge key={key} variant="secondary" className="cursor-pointer gap-1" onClick={() => {
                                    const next = selectedMonths.filter((v) => v !== key)
                                    setSelectedMonths(next)
                                    const monthlyTuition = selectedFee?.amount || 0
                                    setPaymentAmount(String(next.length * monthlyTuition))
                                  }}>
                                    {label}
                                    <span className="text-xs ml-1">&times;</span>
                                  </Badge>
                                )
                              })}
                            </div>
                          )}
                          {selectedMonths.length > 0 && (
                            <p className="text-xs text-muted-foreground">
                              {selectedMonths.length} mois × {(selectedFee?.amount || 0).toLocaleString()} Ar ={' '}
                              <strong>{(selectedMonths.length * (selectedFee?.amount || 0)).toLocaleString()} Ar</strong>
                            </p>
                          )}
                        </div>
                      )}
                  </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium">Montant (Ar)</label>
                  <Input
                    type="number"
                    value={paymentAmount}
                    onChange={(e) => setPaymentAmount(e.target.value)}
                    placeholder="0"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium">Mode de paiement</label>
                  <Combobox
                    options={[
                      { value: 'espèces', label: 'Espèces' },
                      { value: 'virement', label: 'Virement bancaire' },
                      { value: 'mobile', label: 'Mobile money' },
                      { value: 'chèque', label: 'Chèque' }
                    ]}
                    value={paymentMethod}
                    onValueChange={setPaymentMethod}
                    placeholder="Sélectionner..."
                  />
                </div>
                {paymentMethod && paymentMethod !== 'espèces' && (
                  <div className="space-y-2">
                    <label className="text-sm font-medium">Référence (optionnel)</label>
                    <Input
                      value={paymentReference}
                      onChange={(e) => setPaymentReference(e.target.value)}
                      placeholder="Numéro de transaction..."
                    />
                  </div>
                )}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setPaymentDialogOpen(false)}>
                  Annuler
                </Button>
                <Button
                  onClick={handleRecordPayment}
                  disabled={!paymentAmount || savePaymentMutation.isPending}
                >
                  {savePaymentMutation.isPending ? 'Enregistrement...' : 'Enregistrer'}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <Dialog open={!!viewPayment} onOpenChange={(o) => !o && setViewPayment(null)}>
            <DialogContent className="sm:max-w-[420px]">
              <DialogHeader>
                <DialogTitle>Détails du paiement</DialogTitle>
              </DialogHeader>
              {viewPayment && (
                <div className="space-y-3 text-sm">
                  <div className="grid grid-cols-2 gap-2">
                    <span className="text-muted-foreground">Reçu n°</span>
                    <span className="font-medium">{viewPayment.receiptNumber || viewPayment.id.slice(0, 8)}</span>
                    <span className="text-muted-foreground">Date</span>
                    <span className="font-medium">{formatDate(viewPayment.paidAt || viewPayment.dueDate)}</span>
                    <span className="text-muted-foreground">Libellé</span>
                    <span className="font-medium">
  {feeLabelMap[viewPayment.feeStructureId ?? ''] ||
    (viewPayment.feeStructureId === 'monthly' ? 'Écolage mensuel' :
     viewPayment.feeStructureId === 'annual' ? 'Frais annuels' :
     viewPayment.feeStructureId?.replace(/^custom_/, '') || 'Frais de scolarité')}
</span>
                    <span className="text-muted-foreground">Montant payé</span>
                    <span className="font-medium">{viewPayment.paidAmount.toLocaleString()} Ar</span>
                    {viewPayment.amount !== viewPayment.paidAmount && (
                      <>
                        <span className="text-muted-foreground">Montant dû</span>
                        <span className="font-medium">{viewPayment.amount.toLocaleString()} Ar</span>
                      </>
                    )}
                    <span className="text-muted-foreground">Mode de paiement</span>
                    <span className="font-medium capitalize">{viewPayment.paymentMethod || '-'}</span>
                    <span className="text-muted-foreground">Référence</span>
                    <span className="font-medium">{viewPayment.reference || '-'}</span>
                    <span className="text-muted-foreground">Statut</span>
                    <span className="font-medium">
                      <Badge variant={viewPayment.status === 'paid' ? 'default' : viewPayment.status === 'partial' ? 'secondary' : viewPayment.status === 'overdue' ? 'destructive' : 'outline'}>
                        {viewPayment.status === 'paid' ? 'Payé' : viewPayment.status === 'partial' ? 'Partiel' : viewPayment.status === 'overdue' ? 'En retard' : 'En attente'}
                      </Badge>
                    </span>
                    {viewPayment.notes && (
                      <>
                        <span className="text-muted-foreground">Notes</span>
                        <span className="font-medium">{formatNotes(viewPayment.notes)}</span>
                      </>
                    )}
                  </div>
                  <Separator />
                  <div className="flex justify-end">
                    <Button variant="outline" size="sm" onClick={() => { setViewPayment(null); handlePrintReceipt(viewPayment) }}>
                      <PrinterIcon className="mr-1 h-3 w-3" />
                      Imprimer le reçu
                    </Button>
                  </div>
                </div>
              )}
            </DialogContent>
          </Dialog>
        </TabsContent>

        <TabsContent value="documents" className="mt-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Documents</CardTitle>
              <Dialog open={docDialogOpen} onOpenChange={setDocDialogOpen}>
                <DialogTrigger asChild>
                  <Button size="sm">
                    <PlusIcon className="mr-1 h-4 w-4" />
                    Ajouter
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Nouveau document</DialogTitle>
                  </DialogHeader>
                  <div className="space-y-4 py-4">
                    <div className="space-y-2">
                      <label className="text-sm font-medium">Type de document</label>
                      <Combobox
                        options={docNameOptions}
                        value={showOtherInput ? '' : docFileName}
                        onValueChange={handleDocNameChange}
                        placeholder="Choisir un type..."
                        searchPlaceholder="Rechercher..."
                      />
                    </div>
                    {showOtherInput && (
                      <div className="space-y-2">
                        <label className="text-sm font-medium">Nom personnalisé</label>
                        <Input
                          placeholder="Saisir le nom du document..."
                          value={customDocName}
                          onChange={(e) => setCustomDocName(e.target.value)}
                          autoFocus
                        />
                        <p className="text-xs text-muted-foreground">
                          Ce nom sera enregistré dans la base locale pour les prochaines
                          utilisations
                        </p>
                      </div>
                    )}
                    <div className="space-y-2">
                      <label className="text-sm font-medium">Fichier</label>
                      <div className="flex items-center gap-2">
                        <Input type="file" onChange={handleFileSelect} className="flex-1" />
                      </div>
                      {docFile && (
                        <p className="text-xs text-muted-foreground">
                          {docFile.name} ({(docFile.size / 1024).toFixed(1)} Ko)
                        </p>
                      )}
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium">Notes (optionnel)</label>
                      <Input
                        placeholder="Ex: Original rendu aux parents"
                        value={docNotes}
                        onChange={(e) => setDocNotes(e.target.value)}
                      />
                    </div>
                  </div>
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setDocDialogOpen(false)}>
                      Annuler
                    </Button>
                    <Button onClick={handleAddDocument} disabled={!finalFileName || !docFile}>
                      Ajouter
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </CardHeader>
            <CardContent>
              {documents && documents.length > 0 ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Type de document</TableHead>
                      <TableHead>Fichier</TableHead>
                      <TableHead>Notes</TableHead>
                      <TableHead>Date d'ajout</TableHead>
                      <TableHead className="w-20" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {documents.map((doc) => (
                      <TableRow key={doc.id}>
                        <TableCell className="font-medium">{doc.fileName}</TableCell>
                        <TableCell>
                          {doc.fileData ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 gap-1"
                              onClick={() => handleDownloadDocument(doc)}
                            >
                              <DownloadIcon className="h-3.5 w-3.5" />
                              {doc.fileOriginalName || 'Télécharger'}
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">-</span>
                          )}
                        </TableCell>
                        <TableCell className="text-muted-foreground">{doc.notes || '-'}</TableCell>
                        <TableCell>{formatDate(doc.createdAt)}</TableCell>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-destructive"
                            onClick={() => setDeleteDocId(doc.id)}
                          >
                            <TrashIcon className="h-4 w-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <EmptyState
                  title="Aucun document ajouté"
                  description="Ajoutez les pièces du dossier de l'élève (acte de naissance, certificats…)."
                />
              )}
            </CardContent>
          </Card>

          <ConfirmDialog
            open={!!deleteDocId}
            onOpenChange={(o) => {
              if (!o) setDeleteDocId(null)
            }}
            title="Supprimer le document"
            description="Êtes-vous sûr de vouloir supprimer ce document ? Cette action est irréversible."
            confirmLabel="Supprimer"
            cancelLabel="Annuler"
            onConfirm={() => deleteDocId && handleDeleteDocument(deleteDocId)}
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}

/**
 * Parcours de l'élève : choix de l'année affichée sur la fiche (notes,
 * présences, paiements). Par défaut l'année de travail ; en consultation
 * d'archive, l'année choisie en haut de l'écran.
 */
function StudentYearPicker({
  years,
  value,
  current,
  classOf,
  onChange,
  disabled,
}: {
  years: SchoolYear[]
  value: SchoolYear
  current: SchoolYear | null
  classOf: (y: SchoolYear) => string | null
  onChange: (y: SchoolYear) => void
  disabled?: boolean
}): JSX.Element {
  const cls = classOf(value)
  const label = (
    <>
      <CalendarRange className="h-4 w-4" />
      <span className="tabular-nums">{value.label}</span>
      {cls && <span className="font-normal text-muted-foreground">· {cls}</span>}
    </>
  )
  if (disabled || years.length <= 1) {
    return (
      <span className="inline-flex h-9 items-center gap-2 rounded-xl px-3 text-sm font-medium text-foreground/80">
        {label}
      </span>
    )
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="inline-flex h-9 items-center gap-2 rounded-xl px-3 text-sm font-medium transition-colors hover:bg-primary/[0.07]"
          title="Année affichée sur la fiche"
        >
          {label}
          <ChevronDown className="h-3.5 w-3.5 opacity-60" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64 p-1.5">
        {years.map((y) => (
          <DropdownMenuItem key={y.id} onSelect={() => onChange(y)} className="flex items-center justify-between gap-2 rounded-lg px-2 py-2">
            <span>
              <span className={y.id === value.id ? 'font-semibold text-primary' : 'font-medium'}>{y.label}</span>
              {classOf(y) && <span className="ml-1.5 text-xs text-muted-foreground">{classOf(y)}</span>}
            </span>
            {y.id === current?.id && (
              <span className="rounded-full bg-success/10 px-2 py-0.5 text-[10px] font-semibold text-success">En cours</span>
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
