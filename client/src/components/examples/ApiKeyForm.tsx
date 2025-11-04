import { ApiKeyForm } from "../ApiKeyForm";

export default function ApiKeyFormExample() {
  return (
    <div className="max-w-md mx-auto p-4">
      <ApiKeyForm
        onSubmit={(data) => console.log("API credentials submitted:", data)}
        isLoading={false}
      />
    </div>
  );
}
