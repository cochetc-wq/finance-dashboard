# Builds the made-up statements: 13 monthly PDFs (Dec 2024 to Dec 2025) and one CSV (Dec 2025 to Nov 2026).
# December 2025 is in both, on purpose. Also writes three PDF layouts used only by the tests.
import random, csv, os, datetime as D, calendar
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4
R=random.Random(7); H=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); out=H+'/demo-statements'; fx=H+'/test/fixtures'; os.makedirs(fx,exist_ok=True)
tx=[]
def add(d,desc,c,l2=''): tx.append([d,desc,l2,c])
def dd(y,m,d): return D.date(y,m,min(d,calendar.monthrange(y,m)[1]))
months=[(2024,12)]+[(2025,m) for m in range(1,13)]+[(2026,m) for m in range(1,12)]
for i,(y,m) in enumerate(months):
    e=lambda lo,hi:-R.randint(lo*100,hi*100)
    add(dd(y,m,28),'NORTHWIND DESIGN SALARY',295000 if y<2026 else 308000)
    add(dd(y,m,2),'STANDING ORDER RENT','' or -98000,'OAKFIELD LETTING')
    add(dd(y,m,5),'DIRECT DEBIT BRIGHTGRID ENERGY',-int((14500 if m in(12,1,2) else 7200)+R.randint(-900,900)))
    add(dd(y,m,8),'DIRECT DEBIT FIBRELINE BROADBAND',-3299 if i<14 else -3799)
    add(dd(y,m,10),'DIRECT DEBIT PEBBLE MOBILE',-1500)
    add(dd(y,m,12),'CARD PAYMENT STREAMBOX STREAMING',-1299 if i<9 else -1599)
    add(dd(y,m,15),'CARD PAYMENT TUNEWAVE MUSIC',-1099)
    add(dd(y,m,3),'DIRECT DEBIT IRONHOUSE GYM',-3490)
    add(dd(y,m,1),'CARD PAYMENT CITY TRANSIT PASS',-7500)
    add(dd(y,m,29),'TRANSFER TO SAVINGS ACCOUNT',-15000 if y<2026 else -20000)
    for _ in range(R.randint(7,10)): add(dd(y,m,R.randint(1,30)),'CARD PAYMENT '+R.choice(['GREENLEAF GROCERS 0412','GREENLEAF GROCERS 0977','CORNER SUPERMARKET','OLD MILL BAKERY']),e(6,68),R.choice(['','CONTACTLESS']))
    for _ in range(R.randint(5,10)+(3 if m in(7,8,12) else 0)): add(dd(y,m,R.randint(1,30)),'CARD PAYMENT '+R.choice(['LUNA PIZZERIA','BLUE DOOR CAFE','HARBOUR KITCHEN','NOODLE LANE']),e(5,46))
    for _ in range(R.randint(1,4)+(3 if m in(11,12) else 0)): add(dd(y,m,R.randint(1,30)),'CARD PAYMENT '+R.choice(['MARLOW AND FINCH','KOVA STUDIO','PAPERBACK BOOKSHOP','THREADWORKS CLOTHING']),e(12,95))
    if R.random()<.6: add(dd(y,m,R.randint(4,26)),'CASH WITHDRAWAL ATM HIGH ST',-R.choice([2000,4000,6000]))
    if R.random()<.45: add(dd(y,m,R.randint(4,26)),'CARD PAYMENT WELLSPRING PHARMACY',e(6,35))
    if m==7: add(dd(y,m,9),'CARD PAYMENT SOLARA AIRLINE',-28640); add(dd(y,m,18),'CARD PAYMENT HOTEL MIRAMAR',-51200)
    if m==3: add(dd(y,m,17),'DIRECT DEBIT SAFEHAVEN INSURANCE',-46800,'ANNUAL PREMIUM')
    if m==10: add(dd(y,m,14),'LOCAL TAX OFFICE',-38900)
    if m in(5,11): add(dd(y,m,20),'CARD REFUND THREADWORKS CLOTHING',4590)
    if m==6: add(dd(y,m,21),'TRANSFER FROM A SAMPLE',12000)
add(D.date(2025,12,13),'CARD PAYMENT BLUE DOOR CAFE',-450); add(D.date(2025,12,13),'CARD PAYMENT BLUE DOOR CAFE',-450)  # two genuine identical coffees
tx.sort(key=lambda t:t[0]); b=214530
for t in tx: b+=t[3]; t.append(b)
f=lambda c:f'{abs(c)/100:,.2f}'
def pdf(y,m):
    rows=[t for t in tx if (t[0].year,t[0].month)==(y,m)]; last=calendar.monthrange(y,m)[1]
    c=canvas.Canvas(f'{out}/statement-{y}-{m:02d}.pdf',pagesize=A4,invariant=1); page=[0]
    opening=rows[0][4]-rows[0][3]
    def head():
        page[0]+=1; c.setFont('Helvetica-Bold',15); c.drawString(50,790,'Sample Bank'); c.setFont('Helvetica',8)
        c.drawString(50,774,'MADE-UP DATA. Account holder: A. Sample'); c.drawRightString(545,790,f'Page {page[0]}')
        c.drawString(50,762,f'Statement period 1 {calendar.month_name[m]} {y} to {last} {calendar.month_name[m]} {y}')
        c.setFont('Helvetica-Bold',8); yy=735
        c.drawString(50,yy,'Date'); c.drawString(100,yy,'Description'); c.drawRightString(400,yy,'Paid out'); c.drawRightString(470,yy,'Paid in'); c.drawRightString(545,yy,'Balance'); c.setFont('Helvetica',8); return 718
    Y=head(); c.drawString(100,Y,'Opening balance'); c.drawRightString(545,Y,f(opening)); Y-=15
    for d,a,l2,v,bal in rows:
        if Y<80: c.showPage(); Y=head()
        c.drawString(50,Y,f'{d.day:02d} {calendar.month_abbr[m]}'); c.drawString(100,Y,a); c.drawRightString(400 if v<0 else 470,Y,f(v)); c.drawRightString(545,Y,f(bal))
        if l2: Y-=10; c.drawString(100,Y,l2)
        Y-=15
    c.drawString(100,Y,'Closing balance'); c.drawRightString(545,Y,f(rows[-1][4])); c.save()
for y,m in months[:13]: pdf(y,m)
with open(out+'/transactions-last-12-months.csv','w',newline='') as g:
    w=csv.writer(g); w.writerow(['Date','Description','Amount','Balance'])
    for t in reversed([t for t in tx if t[0]>=D.date(2025,12,1)]): w.writerow([t[0].strftime('%d/%m/%Y'),(t[1]+' '+t[2]).strip(),f'{t[3]/100:.2f}',f'{t[4]/100:.2f}'])
# --- test-only layouts ---
def fix(name,draw): c=canvas.Canvas(f'{fx}/{name}.pdf',pagesize=A4,invariant=1); c.setFont('Helvetica',8); draw(c); c.save()
def fr(c):
    c.drawString(40,800,'Releve de compte du 15/12/2024 au 14/01/2025')
    for x,t in((40,'Date'),(90,'Valeur'),(140,"Nature de l'operation")): c.drawString(x,770,t)
    c.drawRightString(470,770,'Debit'); c.drawRightString(550,770,'Credit')
    c.drawString(140,755,'SOLDE CREDITEUR AU 15/12/2024'); c.drawRightString(550,755,'1.250,40')
    y=740
    for a,b,t,d,k,l2 in [('16.12','16.12','CB SUPERMARCHE DU PORT','54,30','',''),('28.12','28.12','VIR RECU SALAIRE','','2.310,00','REF 99812'),('02.01','03.01','PRLV LOYER JANVIER','1 050,00','','AGENCE EXEMPLE'),('05.01','05.01','TOTALENERGIES STATION','61,25','','')]:
        c.drawString(40,y,a); c.drawString(90,y,b); c.drawString(140,y,t)
        if d: c.drawRightString(470,y,d)
        if k: c.drawRightString(550,y,k)
        if l2: y-=10; c.drawString(140,y,l2)
        y-=15
    c.drawString(140,y,'TOTAUX DES MOUVEMENTS'); c.drawRightString(470,y,'1.165,55'); c.drawRightString(550,y,'2.310,00'); y-=15
    c.drawString(140,y,'SOLDE CREDITEUR AU 14/01/2025'); c.drawRightString(550,y,'2.394,85')
fix('french-debit-credit',fr)
def us(c,wrong=False,unsigned=False):
    c.drawString(40,800,'Statement 01/01/2025 - 01/31/2025'); c.drawString(40,770,'Date'); c.drawString(100,770,'Description'); c.drawRightString(450,770,'Amount')
    c.drawString(100,755,'Beginning balance'); c.drawRightString(450,755,'$1,000.00'); y=740
    for a,t,v in [('01/03','COFFEE HOUSE','-4.50'),('01/15','PAYROLL ACME','2,000.00'),('01/20','RENT','-900.00'),('01/20','PARKING','-12.00')]:
        c.drawString(40,y,a); c.drawString(100,y,t); c.drawRightString(450,y,v.replace('-','') if unsigned else v); y-=15
    c.drawString(100,y,'Ending balance'); c.drawRightString(450,y,'$2,093.50' if wrong else '$2,083.50')
def hsbc(c):
    # imitates an HSBC UK layout: type codes, one date for several rows, details over two lines, balance once a day
    R=c.drawRightString; L=c.drawString
    def head(y):
        L(40,y,'Date'); L(95,y,'Pay m e nt t y pe and de t ails'); R(400,y,'£Paid out'); R(470,y,'£Paid in'); R(550,y,'£Balance')
    L(40,800,'Your Bank Account Statement'); L(40,785,'1 June to 30 June 2025'); L(330,785,'Account Summary')
    for i,(a,b) in enumerate([('Opening Balance','1,000.00'),('Payments In','2,500.00'),('Payments Out','1,322.95'),('Closing Balance','2,177.05')]): L(330,770-i*12,a); R(550,770-i*12,b)
    head(700); y=686; L(40,y,'31 May 25'); L(95,y,'BALANCE BROUGHT FORWARD'); R(550,y,'1,000.00')
    def row(y,d,code,l1,l2,out,inn,bal):
        if d: L(40,y,d)
        L(95,y,code); L(122,y,l1)
        if l2: y-=11; L(122,y,l2)
        if out: R(400,y,out)
        if inn: R(470,y,inn)
        if bal: R(550,y,bal)
        return y-11
    y-=11
    for a in [('02 Jun 25','VIS','EXAMPLE STORES 3281','ANYTOWN','17.00','',''),('',')))','CORNER BAKERY','ANYTOWN','5.95','',''),('','DD','SAMPLE BROADBAND','','32.99','','944.06'),('16 Jun 25','CR','EXAMPLE EMPLOYER','SALARY','','2,500.00',''),('','OBP','A SAMPLE','RENT JUNE','1,200.00','','2,244.06')]: y=row(y,*a)
    L(95,y,'BALANCE CARRIED FORWARD'); R(550,y,'2,244.06'); L(40,60,'Example Bank, 1 Example Street'); c.showPage(); c.setFont('Helvetica',8)
    head(780); y=766; L(95,y,'BALANCE BROUGHT FORWARD'); R(550,y,'2,244.06'); y-=11
    for a in [('27 Jun 25','ATM','CASH ANYBANK JUN27','ANYTOWN@08:58','40.00','',''),('',')))','CORNER BAKERY','ANYTOWN','27.01','','2,177.05')]: y=row(y,*a)
    L(40,y,'30 Jun 25'); L(95,y,'BALANCE CARRIED FORWARD'); R(550,y,'2,177.05')
fix('hsbc-style',hsbc)
fix('us-signed',us); fix('wrong-total',lambda c:us(c,True)); fix('unsigned',lambda c:us(c,False,True))
print(len(tx),'rows, closing',tx[-1][4])
