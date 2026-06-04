import MailList from '../components/MailList';
import ReadingPane from '../components/ReadingPane';

export default function Page() {
  return (
    <div className="flex flex-1 h-full overflow-hidden">
      <MailList />
      <ReadingPane />
    </div>
  );
}
